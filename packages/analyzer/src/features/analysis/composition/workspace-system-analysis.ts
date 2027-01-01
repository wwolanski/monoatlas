import { isRepositoryNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import type { ProviderContext, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import { evaluateSystemContracts } from "#src/features/architecture/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled, isRuleExcepted } from "#src/features/repository/index.js";
import { collectRepositorySystemFacts } from "#src/features/repository/typescript.js";
import { composeSystemRuleApplications } from "#src/features/rules/applications.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";

const definitions = new Map(collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => [definition.code, definition]));

type Application = ReturnType<typeof composeSystemRuleApplications>[number];
type Evaluation = ReturnType<typeof evaluateSystemContracts>;
type Finding = Evaluation["findings"][number] & { line?: number; column?: number };
type Issue = { stage: string; code: string; field?: string | null; message: string };

function executionRecord(application: Application, status: ExecutionRecord["status"], paths: readonly string[], description: string, error?: string) {
  return {
    ...createExecutionRecord({
      executor: { provider: "monoatlas", integration: "native", rule: "system-contract" },
      ruleId: application.ruleId,
      status,
      scope: { kind: "paths", paths, coverage: status === "completed" && paths.length ? "observed" : "unknown", description },
      ...(error ? { error: { message: error } } : {}),
    }),
    owner: application.repositoryOwner,
    ruleApplicationId: application.id,
  };
}

function diagnosticFor(finding: Finding, application: Application) {
  const definition = definitions.get(finding.ruleId);
  if (!definition) throw new TypeError(`Missing system rule definition ${finding.ruleId}.`);
  const location = typeof finding.path === "string"
    ? { file: finding.path, ...(finding.line ? { line: finding.line } : {}), ...(finding.column ? { column: finding.column } : {}) }
    : undefined;
  const message = `${finding.message} ${definition.fix}`;
  return createDiagnostic({
    ruleId: finding.ruleId,
    capability: definition.capability ?? "system.contract",
    provider: { id: "monoatlas", rule: "system-contract", version: "2" },
    severity: application.controls.severity ?? definition.defaultSeverity ?? "error",
    certainty: (finding.certainty ?? definition.certainty) as ReturnType<typeof createDiagnostic>["certainty"],
    ...(location ? { location } : {}),
    message,
    evidence: finding.evidence,
    fix: { available: false, automatic: false },
  });
}

type ApplicationStatus = ExecutionRecord["status"] | "violations" | "passed" | "not-run";
interface SystemAnalysis {
  apiVersion: "monoatlas.system-analysis/v1";
  status: "not-applicable" | "error" | "unknown" | "violations" | "passed" | "not-run";
  diagnostics: ReturnType<typeof createDiagnostic>[];
  errors: Issue[];
  unknown: (Evaluation["unknown"][number] & { ruleApplicationId: string; owner: Application["repositoryOwner"] })[];
  execution: WorkspaceRecord[];
  limitations: { ruleId: string; owner: Application["repositoryOwner"]; reason: string }[];
  ruleApplications: (Omit<Application, "execution"> & { execution?: { status: ApplicationStatus } })[];
  observedPaths: readonly string[];
}

function systemFactScopes(root: string, activeApplications: Application[], graph: Pick<ProviderContext["graph"], "edges"> | undefined) {
  const originId = (application: Application) => {
    const origin = application.origins?.[0];
    return origin && typeof origin === "object" && "id" in origin && typeof origin.id === "string" ? origin.id : undefined;
  };
  const idsFor = (ruleId: string) => new Set(activeApplications.filter((application) => application.ruleId === ruleId)
    .map((application) => originId(application)).filter((id): id is string => !!id));
  const environmentApplications = new Set(activeApplications.filter((application) => application.ruleId === "ENV-002")
    .map((application) => application.target.owner));
  const applicationForFact = (ruleId: string, id: string) => activeApplications.find((application) => application.ruleId === ruleId &&
    originId(application) === id);
  return {
    operations: new Set([...idsFor("API-008"), ...idsFor("AUTH-002")]),
    authenticationOperations: idsFor("AUTH-002"),
    consumers: idsFor("API-009"),
    artifacts: idsFor("ARTIFACT-001"),
    environmentApplications, browserEdges: graph?.edges,
    shouldReadPath: (ruleId: string, id: string, _owner: unknown, filename: string) => {
      const application = applicationForFact(ruleId, id) ?? (ruleId === "ENV-002"
        ? activeApplications.find((entry) => entry.ruleId === ruleId && entry.target.owner === id) : null);
      return !application || !isRuleExcepted({ [ruleId]: application.controls }, ruleId, filename, { root });
    },
  };
}

function recordSystemFindings(root: string, application: Application, evaluation: Evaluation, diagnostics: SystemAnalysis["diagnostics"], unknown: SystemAnalysis["unknown"]): "violations" | "unknown" | "excepted" | "passed" {
  let suppressed = false;
  const { findings: appFindings, unknown: appUnknown } = evaluation;
  for (const finding of appFindings) {
    if (!isRuleEnabled({ [application.ruleId]: application.controls }, application.ruleId, finding.path ?? undefined, { root })) { suppressed = true; continue; }
    diagnostics.push(diagnosticFor(finding, application));
  }
  for (const item of appUnknown) {
    if (item.path && !isRuleEnabled({ [application.ruleId]: application.controls }, application.ruleId, item.path, { root })) { suppressed = true; continue; }
    unknown.push({ ...item, ruleApplicationId: application.id, owner: application.repositoryOwner });
  }
  return appFindings.some((finding) => isRuleEnabled({ [application.ruleId]: application.controls }, application.ruleId, finding.path ?? undefined, { root }))
    ? "violations" : unknown.some((item) => item.ruleApplicationId === application.id) ? "unknown" : suppressed ? "excepted" : "passed";
}

function systemAnalysisStatus(selected: boolean, errors: SystemAnalysis["errors"], unknown: SystemAnalysis["unknown"], diagnostics: SystemAnalysis["diagnostics"]): SystemAnalysis["status"] {
  return errors.length ? "error" : selected ? unknown.length ? "unknown" : diagnostics.length ? "violations" : "passed" : "not-run";
}

/** Execute explicit system declarations over static facts; this never runs repository code.
 */
export function runWorkspaceSystemAnalysis({ root, config, inventory, graph, command = "check", eslintArgs = [] }: Pick<ProviderContext, "root" | "config" | "inventory" | "command" | "eslintArgs"> & { graph?: Pick<ProviderContext["graph"], "edges"> }): SystemAnalysis {
  if (typeof root !== "string" || !Array.isArray(inventory?.files)) {
    throw new TypeError("System contract analysis requires a repository root and resolved inventory files.");
  }
  const model = config?.model ?? config;
  const applications = composeSystemRuleApplications(model);
  const selected = isRepositoryNativeCheckSelected(command, eslintArgs);
  const diagnostics: ReturnType<typeof createDiagnostic>[] = [];
  const errors: Issue[] = [];
  const unknown: (Evaluation["unknown"][number] & {ruleApplicationId: string; owner: Application["repositoryOwner"]})[] = [];
  const execution: WorkspaceRecord[] = [];
  const limitations: {ruleId: string; owner: Application["repositoryOwner"]; reason: string}[] = [];
  if (!model?.system) {
    return { apiVersion: "monoatlas.system-analysis/v1", status: "not-applicable", diagnostics, errors, unknown, execution, limitations, ruleApplications: applications, observedPaths: [] };
  }

  const eligiblePathsFor = (application: Application) => (application.target.paths ?? []).filter((filename) => !isRuleExcepted(
    { [application.ruleId]: application.controls }, application.ruleId, filename, { root },
  ));
  const activeApplications = selected ? applications.filter((application) => application.controls.enabled &&
    (!(application.target.paths?.length) || eligiblePathsFor(application).length > 0)) : [];
  const scopes = systemFactScopes(root, activeApplications, graph);

  let facts;
  let globalErrors: Issue[] = [];
  try {
    if (activeApplications.length) {
      facts = collectRepositorySystemFacts({ root, model, inventory: inventory, scopes });
    }
  } catch (cause) {
    const error: Error & { code?: string; field?: string } = cause instanceof Error ? cause : new Error(String(cause));
    globalErrors = [{ stage: "system-contract-analysis", code: error.code ?? "checker-error",
      ...(error.field ? { field: error.field } : {}), message: error.message }];
    errors.push(...globalErrors);
  }

  // Multiple declarations can share both the rule and the source path.
  // Keep the application identity when evaluating the shared facts.
  const active = new Set(activeApplications);
  const executionStates = new Map<string, ApplicationStatus>();
  for (const application of applications) {
    const targetPaths = application.target.paths ?? [];
    const eligiblePaths = eligiblePathsFor(application);
    const fullyExcepted = targetPaths.length > 0 && eligiblePaths.length === 0;
    const evaluation = facts && active.has(application)
      ? evaluateSystemContracts({ model, applications: [application], facts })
      : { findings: [], unknown: [], errors: [] };
    const appErrors = evaluation.errors.map((error) => ({ stage: "system-contract-analysis", ...error }));
    errors.push(...appErrors);
    let status: ExecutionRecord["status"] | "violations" | "passed";
    if (!selected) status = "command-excluded";
    else if (!application.controls.enabled) status = "disabled";
    else if (fullyExcepted) status = "excepted";
    else if (globalErrors.length || appErrors.length) status = "failed";
    else {
      status = recordSystemFindings(root, application, evaluation, diagnostics, unknown);
    }
    executionStates.set(application.id, status);
    const partial = unknown.some((item) => item.ruleApplicationId === application.id);
    const executionStatus = partial ? "unknown" : status === "passed" || status === "violations" ? "completed" : status;
    const environment = application.ruleId === "ENV-002" ? facts?.environment[application.target.owner] : undefined;
    const paths = environment && "paths" in environment ? environment.paths : selected ? eligiblePaths : targetPaths;
    execution.push(executionRecord(application, executionStatus, paths,
      `Static system contract rule ${application.ruleId} for ${application.target.id}.`,
      appErrors[0]?.message ?? globalErrors[0]?.message));
    if (selected && application.ruleId === "AUTH-001" && application.controls.enabled && status !== "excepted") {
      limitations.push({ ruleId: "AUTH-001", owner: application.repositoryOwner,
        reason: "This check validates explicit access declarations only; runtime authentication and authorization behavior requires separate tests." });
    }
    if (selected && application.ruleId === "AUTH-002" && application.controls.enabled && status !== "excepted") {
      limitations.push({ ruleId: "AUTH-002", owner: application.repositoryOwner,
        reason: "This check observes JWT request verification only; it does not verify role-based authorization or runtime route behavior." });
    }
  }

  return {
    apiVersion: "monoatlas.system-analysis/v1",
    status: systemAnalysisStatus(selected, errors, unknown, diagnostics),
    diagnostics, errors, unknown, execution, limitations,
    ruleApplications: applications.map((application) => ({ ...application, execution: { status: executionStates.get(application.id) ?? "not-run" } })),
    observedPaths: facts?.observedPaths ?? [],
  };
}
