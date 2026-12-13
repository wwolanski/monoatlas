import type { ArchitectureNodeInspection, ControlCoverage, ControlExecutor, ControlStatus, ExecutionEvidence } from "#src/features/architecture/index.js";
import { lintToolForRuleExecutor } from "#src/features/architecture/primitives.js";

type Finding = ControlCoverage["rules"][number]["findings"][number] & { readonly evidence?: { readonly owner?: string } };
type ExecutionRecord = ExecutionEvidence["records"][number];
type ControlApplicationInspection = NonNullable<ControlCoverage["rules"][number]["applications"]>[number];
type CoverageApplication = Pick<ControlApplicationInspection,
  "id" | "ruleId" | "owner" | "scope" | "applicability" | "target" | "parameters" | "conditions" | "origins" | "controls"> &
  { readonly unresolvedInputs?: readonly unknown[] };
type RuleApplicationSources = { readonly applications: readonly CoverageApplication[] };
type Obligation = NonNullable<ControlApplicationInspection["obligations"]>[number];
type Binding = Obligation["bindings"][number];
/** Narrow persisted run data accepted by this projection. Storage remains consumer-owned. */
export interface CoverageAssessmentEvidence {
  readonly runId: string;
  readonly planDigest: string;
  readonly freshness: "current" | "stale" | "unknown";
  readonly plan: {
    readonly applications: readonly CoverageApplication[];
    readonly obligations: readonly (Pick<Obligation, "obligationId" | "workspaceId" | "kind" | "controls" | "selection"> & {
      readonly applicationId: string; readonly ruleId: string; readonly keys: readonly string[];
    })[];
    readonly bindings: readonly Omit<Binding, "evidence">[];
    readonly owners: readonly { readonly id: string; readonly root: string; readonly owner?: Obligation["workspaceOwner"] }[];
  };
  readonly evidence: readonly (Binding["evidence"][number] & { readonly bindingId: string })[];
  readonly assessments: readonly { readonly obligationId: string; readonly applicationId: string; readonly ruleId: string;
    readonly bindingIds: readonly string[]; readonly evidenceIds: readonly string[];
    readonly verdict: "passed" | "violated" | "inconclusive" | null; readonly gaps: readonly string[]; readonly reason: string }[];
}
interface CoverageOptions {
  rules?: readonly string[]; reviews?: ArchitectureNodeInspection["reviews"]; path?: string | null;
  definitions?: readonly { readonly code: string; readonly capability?: string | null; readonly certainty?: string;
    readonly defaultSeverity?: string; readonly executors: readonly ControlExecutor[] }[];
  controls?: Readonly<Record<string, { readonly enabled: boolean; readonly severity?: string | null; readonly exceptions?: readonly string[] }>> | null;
  exceptedRules?: readonly string[]; ignored?: boolean; ignoredRules?: readonly string[];
  availableExecutors?: readonly ControlExecutor[] | null; unknownExecutors?: readonly ControlExecutor[];
  providerStates?: Readonly<Record<string, { readonly enabled?: boolean; readonly selected?: boolean }>>;
  execution?: ExecutionEvidence | null; diagnostics?: readonly Finding[];
  ruleApplications?: RuleApplicationSources | null;
  assessmentEvidence?: CoverageAssessmentEvidence | null;
}

function applicationInspection(assessmentEvidence: CoverageAssessmentEvidence | null) {
  const plan = assessmentEvidence?.plan;
  const plannedIds = new Set(plan?.applications.map(({ id }) => id));
  const bindings = new Map((plan?.bindings ?? []).map((binding) => [binding.bindingId, binding]));
  const owners = new Map((plan?.owners ?? []).map((owner) => [owner.id, owner]));
  const evidence = new Map((assessmentEvidence?.evidence ?? []).map((item) => [item.evidenceId, item]));
  const assessments = new Map((assessmentEvidence?.assessments ?? []).map((item) =>
    [JSON.stringify([item.applicationId, item.ruleId, item.obligationId]), item]));
  return (applications: readonly CoverageApplication[]): readonly ControlApplicationInspection[] =>
    applications.map((application) => {
      const planned = plannedIds.has(application.id);
      const scoped = (plan?.obligations ?? []).filter(({ applicationId, ruleId: id }) =>
        applicationId === application.id && id === application.ruleId);
      let incomplete = assessmentEvidence !== null && (!planned || !scoped.length);
      const projected = scoped.map((obligation) => {
        const assessment = assessments.get(JSON.stringify([application.id, application.ruleId, obligation.obligationId]));
        if (!assessment) incomplete = true;
        const missingEvidenceIds = assessment?.evidenceIds.filter((evidenceId) => !evidence.has(evidenceId)) ?? [];
        if (missingEvidenceIds.length) incomplete = true;
        const bindingDetails = assessment?.bindingIds.map((bindingId) => {
          const binding = bindings.get(bindingId);
          if (!binding) incomplete = true;
          const evidenceIds = assessment.evidenceIds.filter((evidenceId) => evidence.get(evidenceId)?.bindingId === bindingId);
          const evidenceDetails = evidenceIds.flatMap((evidenceId) => {
            const item = evidence.get(evidenceId);
            if (!item) return [];
            return [item];
          });
          return binding ? { ...binding, evidence: evidenceDetails } : null;
        }).filter((item): item is NonNullable<typeof item> => item !== null) ?? [];
        const owner = obligation.workspaceId ? owners.get(obligation.workspaceId) : undefined;
        return {
          obligationId: obligation.obligationId,
          workspaceId: obligation.workspaceId,
          workspaceRoot: owner?.root ?? null,
          workspaceOwner: owner?.owner ?? null,
          kind: obligation.kind,
          paths: obligation.keys,
          selection: obligation.selection,
          controls: obligation.controls,
          assessment: assessment ? { verdict: assessment.verdict, gaps: assessment.gaps, reason: assessment.reason } : null,
          missingEvidenceIds,
          bindings: bindingDetails,
        };
      });
      const { id, ruleId, owner, scope, applicability, target, parameters, conditions, origins, controls } = application;
      return {
        id, ruleId, owner, scope, applicability, target, parameters, conditions, origins, controls,
        assessmentStatus: assessmentEvidence === null ? "not-run" as const : !planned ? "not-in-run" as const
          : incomplete ? "incomplete" as const : "recorded" as const,
        obligations: assessmentEvidence === null ? null : projected,
      };
    });
}

function assessmentStatus(applications: readonly ControlApplicationInspection[], path: string | null,
  freshness: CoverageAssessmentEvidence["freshness"]): ControlStatus {
  if (freshness !== "current") return "unknown";
  const obligations = applications.flatMap((application) => application.obligations ?? []);
  const selected = path === null ? obligations : obligations.filter((obligation) =>
    obligation.paths.some((file) => file === path || file.startsWith(path + "/")));
  for (const { assessment, bindings } of selected) {
    if (assessment?.verdict !== "violated") continue;
    if (path === null) return "violations";
    const findings = bindings.flatMap(({ evidence }) => evidence.flatMap((item) => item.findings));
    if (findings.some(({ effective, location }) => effective &&
      (location?.file === path || location?.file?.startsWith(path + "/")))) return "violations";
  }
  if (!selected.length || applications.some((app) => app.assessmentStatus !== "recorded")) return "unknown";
  return selected.every(({ assessment }) => assessment?.verdict === "passed") ? "passed" : "unknown";
}

/**
 * Project declared rules, runtime configuration and execution evidence without
 * treating a policy binding or a successful provider command as a path check.
 * Runtime adapters supply normalized controls and path exclusion decisions.
 */
export function getControlCoverage({
  rules = [], reviews = [], path = null, definitions = [], controls = null,
  exceptedRules = [], ignored = false, ignoredRules = [], availableExecutors = null, unknownExecutors = [],
  providerStates = {}, execution = null, diagnostics = [], ruleApplications = null, assessmentEvidence = null,
}: CoverageOptions = {}): ControlCoverage {
  if (execution && execution.apiVersion !== "monoatlas.execution/v1") {
    throw new TypeError("Unsupported execution evidence version");
  }
  const byId = new Map(definitions.map((definition) => [definition.code, definition]));
  const key = (executor: ControlExecutor) => `${executor.provider}:${executor.integration}:${executor.rule}`;
  const available = availableExecutors === null ? null : new Set(availableExecutors.map(key));
  const unknown = new Set(unknownExecutors.map(key));
  const diagnosticsByRule = new Map<string, Finding[]>();
  for (const diagnostic of diagnostics) {
    const ruleDiagnostics = diagnosticsByRule.get(diagnostic.ruleId) ?? [];
    ruleDiagnostics.push(diagnostic);
    diagnosticsByRule.set(diagnostic.ruleId, ruleDiagnostics);
  }
  const recordsByExecutor = new Map<string, ExecutionRecord[]>();
  const failedCommandRecordsByTool = new Map<string | null, ExecutionRecord>();
  for (const record of execution?.records ?? []) {
    const executorKey = key(record.executor);
    const executorRecords = recordsByExecutor.get(executorKey) ?? [];
    executorRecords.push(record);
    recordsByExecutor.set(executorKey, executorRecords);
    if (record.status === "failed" && record.executor.integration === "command" &&
        !failedCommandRecordsByTool.has(record.executor.provider)) {
      failedCommandRecordsByTool.set(record.executor.provider, record);
    }
  }
  const inspectApplications = applicationInspection(assessmentEvidence);
  const declared = ruleApplications?.applications ?? [];
  const declaredIds = new Set(declared.map(({ id }) => id));
  const allApplications = [...declared, ...(assessmentEvidence?.plan.applications ?? []).filter(({ id }) => !declaredIds.has(id))];
  const items = [...new Set(rules)].sort().map((ruleId) => {
    const definition = byId.get(ruleId);
    const ruleSources = allApplications.filter((application) => application.ruleId === ruleId);
    const applications = ruleSources.filter((application) => path === null || application.target.paths.some((target) =>
      target === "." || path === target || path.startsWith(`${target}/`)) &&
      !application.target.excludedPaths?.some((target) => path === target || path.startsWith(`${target}/`)));
    const outOfScope = ruleSources.length > 0 && (applications.length === 0 || applications.every((application) => application.applicability === "out-of-scope"));
    const unresolved = applications.some((application) => application.applicability === "unknown" || application.unresolvedInputs?.length);
    const control = controls?.[ruleId];
    const configuration = {
      enabled: control?.enabled ?? null,
      severity: control?.severity ?? definition?.defaultSeverity ?? null,
      exceptions: control?.exceptions ?? [],
      excepted: exceptedRules.includes(ruleId) ? true : controls === null ? null : false,
    };
    const findings = (diagnosticsByRule.get(ruleId) ?? []).filter((diagnostic) =>
      (path === null || diagnostic.location?.file === path || diagnostic.location?.file?.startsWith(`${path}/`) || diagnostic.evidence?.owner === path));
    const executors = (definition?.executors ?? []).map((executor): ControlCoverage["rules"][number]["executors"][number] => {
      const availability = available === null || unknown.has(key(executor)) ? "unknown" : available.has(key(executor)) ? "available" : "unavailable";
      const provider = providerStates[key(executor)] ?? {};
      const records = (recordsByExecutor.get(key(executor)) ?? []).filter((record) =>
        record.ruleId === undefined || record.ruleId === ruleId);
      const failedCommand = failedCommandRecordsByTool.get(lintToolForRuleExecutor(executor));
      const failed = records.find((record) => record.status === "failed") ?? failedCommand;
      const observed = records.filter((record) => record.status === "completed" &&
        // A filtered definition list cannot establish that an old executor
        // checked this requirement. Positive evidence must name its public ID.
        record.ruleId === ruleId &&
        record.scope.coverage === "observed" && path !== null && record.scope.paths.includes(path));
      let status: ControlStatus = "not-run";
      if (availability === "unavailable") status = "unavailable";
      else if (provider.enabled === false) status = "provider-disabled";
      else if (provider.selected === false) status = "command-excluded";
      else if (failed) status = "failed";
      else if (observed.length) status = findings.length ? "violations" : "passed";
      else if (execution) status = "unknown";
      return { executor, availability, provider, status,
        evidence: failed && !records.includes(failed) ? [...records, failed] : records,
        ...(failed ? { error: failed.error } : {}) };
    });
    const details = inspectApplications(applications);
    let status: ControlStatus = "not-run";
    if (configuration.enabled === false) status = "disabled";
    else if (configuration.excepted) status = "excepted";
    else if (ignored || ignoredRules.includes(ruleId)) status = "ignored";
    else if (outOfScope) status = "out-of-scope";
    else if (definition?.certainty === "semantic-review") status = "review";
    else if (assessmentEvidence) status = assessmentStatus(details, path, assessmentEvidence.freshness);
    else if (!executors.length || executors.every((executor) => executor.status === "unavailable")) status = "unavailable";
    else if (executors.some((executor) => executor.status === "failed")) status = "failed";
    else if (findings.length) status = "violations";
    else if (!unresolved && executors.every((executor) => executor.status === "passed")) status = "passed";
    else if (executors.every((executor) => executor.status === "provider-disabled")) status = "provider-disabled";
    else if (executors.every((executor) => executor.status === "command-excluded")) status = "command-excluded";
    else if (execution) status = "unknown";
    return { ruleId, capability: definition?.capability ?? null, certainty: definition?.certainty ?? null,
      configuration, status, executors, findings,
      applications: details };
  });
  return {
    apiVersion: "monoatlas.control-coverage/v1",
    scope: path === null ? { kind: "repository" } : { kind: "path", path },
    analysis: { status: execution || assessmentEvidence ? "recorded" : "not-run" },
    ...(assessmentEvidence ? { assessmentRun: { runId: assessmentEvidence.runId, planDigest: assessmentEvidence.planDigest,
      freshness: assessmentEvidence.freshness } } : {}),
    rules: items,
    reviews: reviews.map((review) => ({ ...review, status: "review" })),
  };
}
