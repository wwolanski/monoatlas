import type { ArchitectureNodeInspection, ControlCoverage, ControlExecutor, ControlStatus, ExecutionEvidence } from "#src/features/architecture/index.js";
import { lintToolForRuleExecutor } from "#src/features/architecture/primitives.js";

type Finding = ControlCoverage["rules"][number]["findings"][number] & { readonly evidence?: { readonly owner?: string } };
type ExecutionRecord = ExecutionEvidence["records"][number];
interface CoverageOptions {
  rules?: readonly string[]; reviews?: ArchitectureNodeInspection["reviews"]; path?: string | null;
  definitions?: readonly { readonly code: string; readonly capability?: string | null; readonly certainty?: string;
    readonly defaultSeverity?: string; readonly executors: readonly ControlExecutor[] }[];
  controls?: Readonly<Record<string, { readonly enabled: boolean; readonly severity?: string | null; readonly exceptions?: readonly string[] }>> | null;
  exceptedRules?: readonly string[]; ignored?: boolean; ignoredRules?: readonly string[];
  availableExecutors?: readonly ControlExecutor[] | null; unknownExecutors?: readonly ControlExecutor[];
  providerStates?: Readonly<Record<string, { readonly enabled?: boolean; readonly selected?: boolean }>>;
  execution?: ExecutionEvidence | null; diagnostics?: readonly Finding[];
  ruleApplications?: { readonly apiVersion?: string; readonly applications: readonly {
    readonly ruleId: string; readonly applicability: string; readonly unresolvedInputs?: readonly unknown[];
    readonly target: { readonly paths: readonly string[]; readonly excludedPaths?: readonly string[] };
  }[] } | null;
}

/**
 * Project declared rules, runtime configuration and execution evidence without
 * treating a policy binding or a successful provider command as a path check.
 * Runtime adapters supply normalized controls and path exclusion decisions.
 */
export function getControlCoverage({
  rules = [], reviews = [], path = null, definitions = [], controls = null,
  exceptedRules = [], ignored = false, ignoredRules = [], availableExecutors = null, unknownExecutors = [],
  providerStates = {}, execution = null, diagnostics = [], ruleApplications = null,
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
  const items = [...new Set(rules)].sort().map((ruleId) => {
    const definition = byId.get(ruleId);
    const ruleSources = ruleApplications?.applications.filter((application) => application.ruleId === ruleId) ?? [];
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
    let status: ControlStatus = "not-run";
    if (configuration.enabled === false) status = "disabled";
    else if (configuration.excepted) status = "excepted";
    else if (ignored || ignoredRules.includes(ruleId)) status = "ignored";
    else if (outOfScope) status = "out-of-scope";
    else if (definition?.certainty === "semantic-review") status = "review";
    else if (!executors.length || executors.every((executor) => executor.status === "unavailable")) status = "unavailable";
    else if (executors.some((executor) => executor.status === "failed")) status = "failed";
    else if (findings.length) status = "violations";
    else if (!unresolved && executors.every((executor) => executor.status === "passed")) status = "passed";
    else if (executors.every((executor) => executor.status === "provider-disabled")) status = "provider-disabled";
    else if (executors.every((executor) => executor.status === "command-excluded")) status = "command-excluded";
    else if (execution) status = "unknown";
    return { ruleId, capability: definition?.capability ?? null, certainty: definition?.certainty ?? null,
      configuration, status, executors, findings };
  });
  return {
    apiVersion: "monoatlas.control-coverage/v1",
    scope: path === null ? { kind: "repository" } : { kind: "path", path },
    analysis: { status: execution ? "recorded" : "not-run" },
    rules: items,
    reviews: reviews.map((review) => ({ ...review, status: "review" })),
  };
}
