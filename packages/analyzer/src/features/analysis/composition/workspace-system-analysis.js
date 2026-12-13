import { isRepositoryNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import { evaluateSystemContracts } from "#src/features/architecture/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled, isRuleExcepted } from "#src/features/repository/index.js";
import { collectRepositorySystemFacts } from "#src/features/repository/typescript.js";
import { composeSystemRuleApplications } from "#src/features/rules/applications.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";

const definitions = new Map(collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => [definition.code, definition]));

function executionRecord(application, status, paths, description, error) {
  return {
    ...createExecutionRecord({
      executor: { provider: "monoatlas", integration: "native", rule: "system-contract" },
      ruleId: application.ruleId,
      status,
      scope: { kind: "paths", paths, coverage: ["passed", "violations"].includes(status) ? "observed" : "unknown", description },
      ...(error ? { error: { message: error } } : {}),
    }),
    owner: application.repositoryOwner,
    ruleApplicationId: application.id,
  };
}

function within(root, filename) {
  return filename === root || filename.startsWith(`${root}/`);
}

function diagnosticFor(finding, application) {
  const definition = definitions.get(finding.ruleId);
  if (!definition) throw new TypeError(`Missing system rule definition ${finding.ruleId}.`);
  const location = typeof finding.path === "string"
    ? { file: finding.path, ...(finding.line ? { line: finding.line } : {}), ...(finding.column ? { column: finding.column } : {}) }
    : undefined;
  const message = `${finding.message} ${definition.fix}`;
  return createDiagnostic({
    ruleId: finding.ruleId,
    capability: definition.capability,
    provider: { id: "monoatlas", rule: "system-contract", version: "2" },
    severity: application.controls.severity ?? definition.defaultSeverity ?? "error",
    certainty: finding.certainty ?? definition.certainty,
    ...(location ? { location } : {}),
    message,
    evidence: finding.evidence,
    fix: { available: false, automatic: false },
  });
}

/** Execute explicit system declarations over static facts; this never runs repository code.
 * @param {import("#src/features/analysis/application/workspace-contracts.js").WorkspaceContext & {
 *   inventory: import("#src/features/analysis/application/workspace-contracts.js").WorkspaceInventory;
 * }} [options]
 */
export function runWorkspaceSystemAnalysis({ root, config, inventory, command = "check", eslintArgs = [] } = {}) {
  if (typeof root !== "string" || !Array.isArray(inventory?.files)) {
    throw new TypeError("System contract analysis requires a repository root and resolved inventory files.");
  }
  const model = config?.model ?? config;
  const applications = composeSystemRuleApplications(model);
  const selected = isRepositoryNativeCheckSelected(command, eslintArgs);
  const diagnostics = [];
  const errors = [];
  const unknown = [];
  const execution = [];
  const limitations = [];
  if (!model?.system) {
    return { apiVersion: "monoatlas.system-analysis/v1", status: "not-applicable", diagnostics, errors, unknown, execution, limitations, ruleApplications: applications, observedPaths: [] };
  }

  const eligiblePathsFor = (application) => (application.target.paths ?? []).filter((filename) => !isRuleExcepted(
    { [application.ruleId]: application.controls }, application.ruleId, filename, { root },
  ));
  const activeApplications = selected ? applications.filter((application) => application.controls.enabled &&
    (!(application.target.paths?.length) || eligiblePathsFor(application).length > 0)) : [];
  const idsFor = (ruleId) => new Set(activeApplications.filter((application) => application.ruleId === ruleId)
    .map((application) => application.origins?.[0]?.id).filter(Boolean));
  const environmentApplications = new Set(activeApplications.filter((application) => application.ruleId === "ENV-002")
    .map((application) => application.target.owner));
  const applicationForFact = (ruleId, id) => activeApplications.find((application) => application.ruleId === ruleId &&
    application.origins?.[0]?.id === id);
  const scopes = {
    operations: new Set([...idsFor("API-008"), ...idsFor("AUTH-002")]),
    authenticationOperations: idsFor("AUTH-002"),
    consumers: idsFor("API-009"),
    artifacts: idsFor("ARTIFACT-001"),
    environmentApplications,
    shouldReadPath: (ruleId, id, _owner, filename) => {
      const application = applicationForFact(ruleId, id) ?? (ruleId === "ENV-002"
        ? activeApplications.find((entry) => entry.ruleId === ruleId && entry.target.owner === id) : null);
      return !application || !isRuleExcepted({ [ruleId]: application.controls }, ruleId, filename, { root });
    },
  };

  let facts;
  let globalErrors = [];
  try {
    if (activeApplications.length) {
      facts = collectRepositorySystemFacts({ root, model, inventory, scopes });
    }
  } catch (error) {
    globalErrors = [{ stage: "system-contract-analysis", code: error.code ?? "checker-error",
      ...(error.field ? { field: error.field } : {}), message: error.message }];
    errors.push(...globalErrors);
  }

  const evaluation = selected && facts
    ? evaluateSystemContracts({ model, applications: activeApplications, facts })
    : { findings: [], unknown: [], errors: [] };
  const scopedErrors = evaluation.errors.map((error) => ({ stage: "system-contract-analysis", ...error }));
  errors.push(...scopedErrors);
  const executionStates = new Map();
  for (const application of applications) {
    const targetPaths = application.target.paths ?? [];
    const eligiblePaths = eligiblePathsFor(application);
    const fullyExcepted = targetPaths.length > 0 && eligiblePaths.length === 0;
    const appErrors = scopedErrors.filter((error) => error.ruleApplicationId === application.id);
    let status;
    if (!selected) status = "command-excluded";
    else if (!application.controls.enabled) status = "disabled";
    else if (fullyExcepted) status = "excepted";
    else if (globalErrors.length || appErrors.length) status = "failed";
    else {
      let suppressed = false;
      const appFindings = evaluation.findings.filter((entry) => entry.ruleId === application.ruleId &&
        within(targetPaths[0] ?? "", entry.path ?? ""));
      const appUnknown = evaluation.unknown.filter((entry) => entry.ruleId === application.ruleId &&
        (!entry.path || targetPaths.some((target) => within(target, entry.path) || within(entry.path, target))));
      for (const finding of appFindings) {
        if (!isRuleEnabled({ [application.ruleId]: application.controls }, application.ruleId, finding.path, { root })) { suppressed = true; continue; }
        diagnostics.push(diagnosticFor(finding, application));
      }
      for (const item of appUnknown) {
        if (item.path && !isRuleEnabled({ [application.ruleId]: application.controls }, application.ruleId, item.path, { root })) { suppressed = true; continue; }
        unknown.push({ ...item, ruleApplicationId: application.id, owner: application.repositoryOwner });
      }
      status = appFindings.some((finding) => isRuleEnabled({ [application.ruleId]: application.controls }, application.ruleId, finding.path, { root }))
        ? "violations" : unknown.some((item) => item.ruleApplicationId === application.id) ? "unknown" : suppressed ? "excepted" : "passed";
    }
    executionStates.set(application.id, status);
    const executionStatus = ["passed", "violations"].includes(status) ? "completed" : status;
    execution.push(executionRecord(application, executionStatus, selected ? eligiblePaths : targetPaths,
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
    status: errors.length ? "error" : selected ? unknown.length ? "unknown" : diagnostics.length ? "violations" : "passed" : "not-run",
    diagnostics, errors, unknown, execution, limitations,
    ruleApplications: applications.map((application) => ({ ...application, execution: { status: executionStates.get(application.id) ?? "not-run" } })),
    observedPaths: facts?.observedPaths ?? [],
  };
}
