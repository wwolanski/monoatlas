import { testingReply } from "#src/features/analysis/application/execute-workspace.js";
import { errorMessage } from "#src/features/analysis/application/observe-workspace.js";
import type { ProviderOutput, Rules, TestingResponse, WorkspaceContext, WorkspaceInventory, WorkspaceOperations, WorkspaceRecord, WorkspaceReport, WorkspaceScope } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { workspaceLintFiles } from "#src/features/analysis/application/workspace-arguments.js";
import type { FixOutcome, WorkspaceExecutionResult, WorkspaceReadResult } from "#src/features/analysis/application/workspace-execution.types.js";
import type { ObservationData } from "#src/features/analysis/application/workspace-observation.types.js";
import { workspaceMeasure } from "#src/features/analysis/application/workspace-plan.js";
import type { StoppedWorkspace } from "#src/features/analysis/application/workspace-plan.types.js";
import { diagnosticSelected } from "#src/features/analysis/application/workspace-repository-checks.js";
import { analysisEvidenceData } from "#src/features/analysis/domain/analysis-evidence.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import type { RepositoryModel } from "#src/features/architecture/index.js";
import { seedDataFingerprint } from "#src/features/architecture/primitives.js";
import { deduplicateDiagnostics, diagnosticsSummary } from "#src/features/diagnostics/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";

type FinalizationOperations = Pick<WorkspaceOperations, "measure" | "fingerprint" | "describeToolchain" | "finish" | "cleanupFailures" | "evidenceFingerprint">;

function analysisPolicy(configModel: RepositoryModel): WorkspaceReport["policy"] {
  const configured = configModel.tooling?.rules;
  const globalRules: Rules = configured && typeof configured === "object" ? { ...configured } : {};
  const scopes = [{ kind: "repository", id: "repository", rules: globalRules },
    ...(configModel.applications ?? []).map((application) => ({ kind: "application", id: application.id,
      rules: { ...globalRules, ...(application.rules ?? {}) } }))];
  const controls = scopes.flatMap(({ kind, id, rules }) => Object.entries(rules).map(([ruleId]) => {
    const normalized = getRuleControl(rules, ruleId);
    return { scope: { kind, id }, ruleId, enabled: normalized.enabled,
      severity: normalized.severity, exceptions: normalized.exceptions };
  }));
  controls.sort((left, right) => `${left.scope.kind}:${left.scope.id}:${left.ruleId}`
    .localeCompare(`${right.scope.kind}:${right.scope.id}:${right.ruleId}`, "en"));
  return { apiVersion: "monoatlas.analysis-policy/v1", status: "observed", controls };
}

function testingOwnerReference(owner?: Owner | null) {
  if (owner?.kind === "repository") return "repository";
  const id = owner?.applicationId ?? owner?.packageId ?? owner?.technicalId;
  return id && owner ? `${owner.kind}:${id}` : null;
}

function projectTestingRecords(records: WorkspaceRecord[], scope: WorkspaceScope, inventory: WorkspaceInventory) {
  const omitted = new Set(scope.omittedWorkspaceIds);
  const omittedOwners = new Set(inventory.nodes.filter(({ id }) => omitted.has(id)).map(({ owner }) => testingOwnerReference(owner)).filter(Boolean));
  return records.map((record) => {
    const selected = typeof record.owner === "string" ? !omittedOwners.has(record.owner)
      : record.owner?.workspaceId === undefined || !omitted.has(record.owner.workspaceId);
    return { ...record, status: selected ? record.status : "not-selected", scope: { ...record.scope,
      ...(selected ? {} : { paths: [], exceptions: [] }),
      coverage: scope.full ? record.scope.coverage : "unknown",
      description: selected ? `${record.scope.description} Analysis scope: ${scope.full ? "full repository" : "selected or affected subset"}.`
        : "Owner omitted from the analysis scope. Testing declarations were still validated against the full repository model.",
    } };
  });
}

function collectStaticTesting(result: WorkspaceReport, { output: testing, error }: TestingResponse, errorIndex: number,
  cache: object[], scope: WorkspaceScope, workspace: WorkspaceInventory) {
  if (error) {
    const { message } = error;
    result.errors.splice(errorIndex, 0, { stage: "testing-system", code: "inspection-error", message });
    result.execution.records.unshift({ executor: { provider: "monoatlas", integration: "native", rule: "testing-system" },
      ruleId: "TEST-008", status: "failed", scope: { kind: "repository", paths: [], coverage: "unknown",
        description: "Test convention inspection did not complete." }, error: { message } });
    return;
  }
  if (testing.syntaxCache) cache.push(testing.syntaxCache);
  result.testing = { apiVersion: "monoatlas.testing-analysis/v1", status: "static", capabilities: testing.capabilities,
    limitations: [...(testing.limitations ?? []),
      "Runner discovery and execution are explicit operations; static analysis does not establish that tests ran.",
      "Code coverage and behavioral requirement evidence are not produced by static analysis."] };
  result.diagnostics.unshift(...testing.diagnostics.filter((diagnostic) => diagnosticSelected(diagnostic, scope, workspace)));
  result.unknown.unshift(...testing.unknown.filter((item) => !item.path || diagnosticSelected({ location: { file: item.path } }, scope, workspace)));
  result.execution.records.unshift(...projectTestingRecords(testing.records, scope, workspace));
  result.errors.splice(errorIndex, 0, ...(testing.errors ?? []).map((issue) => ({ stage: "testing-system", ...issue })));
  if (!scope.full) result.limitations.unshift("Test convention inspection was selected or affected scoped; it does not establish a full repository test gate.");
}

function observedReport(context: WorkspaceContext, observation: ObservationData, performance: WorkspaceReport["performance"]): WorkspaceReport {
  const { root, config, command } = context;
  const { workspace, graph, scope, toolchain } = observation;
  return { apiVersion: "monoatlas.analysis/v2", ok: false, status: "error", command, root,
    format: config.tooling.tools.output.format, diagnostics: [], errors: [...observation.errors], lintResults: [], policy: analysisPolicy(config.model),
    summary: diagnosticsSummary([]), providerSummary: diagnosticsSummary([]),
    execution: { apiVersion: "monoatlas.execution/v2", records: [...observation.records] }, coverage: null,
    configuration: observation.configuration, repository: config.model,
    limitations: [...(workspace?.selection?.limitations ?? []), ...(workspaceLintFiles(context.eslintArgs ?? []).length
      ? ["ESLint was restricted to explicit files; this run does not establish full-owner coverage."] : [])], unknown: [], freshness: { status: "unknown", fingerprint: null }, performance,
    ...(workspace ? { workspace } : {}), ...(graph ? { graph } : {}), ...(scope ? { scope } : {}), ...(toolchain ? { toolchain } : {}) };
}

function fingerprintReport(operations: Pick<WorkspaceOperations, "measure" | "evidenceFingerprint">, report: WorkspaceReport): WorkspaceReport {
  const measure = workspaceMeasure(operations, report.performance);
  report.evidenceFingerprint = measure("serialize-and-fingerprint", () => operations.evidenceFingerprint?.(report) ?? seedDataFingerprint(analysisEvidenceData(report)));
  return report;
}

function mergeFixOutcome(report: WorkspaceReport, fix: FixOutcome | undefined, signal: AbortSignal | undefined) {
  if (!fix) return;
  const additionalErrors = fix.errors.filter((error) => !report.errors.some((existing) =>
    existing.message === error.message && seedDataFingerprint(existing.owner ?? null) === seedDataFingerprint(error.owner ?? null)));
  if (additionalErrors.length) {
    report.errors.push(...additionalErrors.map((error) => ({ ...error, stage: "eslint-fix" })));
    report.ok = false;
    report.status = "error";
  }
  if (fix.interrupted || signal?.aborted) report.limitations.push("Autofix was interrupted. Earlier writes may have changed files.");
}

export function finalizeStoppedWorkspace(operations: Pick<WorkspaceOperations, "measure" | "evidenceFingerprint">, context: WorkspaceContext,
  stopped: StoppedWorkspace, fix?: FixOutcome): WorkspaceReport {
  const report = observedReport(context, stopped.data, stopped.performance);
  mergeFixOutcome(report, fix, context.signal);
  return fingerprintReport(operations, report);
}

function appendProviderOutput(result: WorkspaceReport, output: ProviderOutput) {
  result.performance.stages.push(...(output.performance?.stages ?? []));
  result.diagnostics.push(...output.diagnostics);
  result.errors.push(...output.errors);
  result.execution.records.push(...output.execution);
  result.limitations.push(...(output.limitations ?? []));
  if (output.projects && result.graph) result.graph = { ...result.graph, typecheckProjects: output.projects };
  if (output.server) result.server = output.server;
  if (output.system) result.system = output.system;
  if (output.styles) (result.styles ??= []).push(...output.styles);
  if (output.styleEvidence) (result.styleEvidence ??= []).push(...output.styleEvidence);
  result.unknown.push(...(output.unknown ?? []));
}

/** Merge logical execution order, regardless of provider completion order. */
function assembleWorkspace(execution: WorkspaceReadResult): WorkspaceReport {
  const { plan, context, repository, extensions, replies } = execution;
  const { observation, performance } = plan;
  const { testingErrorIndex, workspace, scope } = observation;
  const result = observedReport(context, observation, performance);
  const testSyntaxCache = workspace.testSyntaxCache ? [workspace.testSyntaxCache] : [];
  if (repository) {
    appendProviderOutput(result, repository);
    if (repository.portsAndAdapters) result.portsAndAdapters = repository.portsAndAdapters;
  }
  if (extensions) appendProviderOutput(result, extensions);
  for (const item of replies) {
    if (item.performance) result.performance.stages.push(item.performance);
    if (testingReply(item)) {
      collectStaticTesting(result, item, testingErrorIndex, testSyntaxCache, scope, workspace);
    } else if (!item.error) {
      appendProviderOutput(result, item.output);
    } else {
      const error = item.error;
      result.errors.push({ stage: "workspace-execution", provider: item.id, code: error.code, message: errorMessage(error) });
      const integration = `workspace-${item.id}`;
      result.execution.records.push({ executor: { provider: "monoatlas", integration: "composition", rule: integration },
        owner: { kind: "repository" }, status: "failed", scope: { kind: "repository", paths: [], coverage: "unknown", description: "Provider failed before returning owner records." }, error: { message: errorMessage(error) } });
    }
  }
  if (testSyntaxCache.length) result.performance.testSyntaxCache = testSyntaxCache;
  return result;
}

/** The lifecycle calls this at its commit boundary, after provider work has settled. */
export function finalizeWorkspace(operations: FinalizationOperations, execution: WorkspaceExecutionResult): WorkspaceReport {
  const { context } = execution;
  if (execution.kind === "stopped") return finalizeStoppedWorkspace(operations, context, execution.stopped, execution.fix);
  const { root } = context;
  const { observation } = execution.plan;
  const { workspace, scope, discovered, before, observedBefore, observedPaths, semanticObservation, deferredSymlinkIssues } = observation;
  const semanticFingerprint = semanticObservation?.fingerprint;
  const { describeToolchain } = operations;
  const result = assembleWorkspace(execution);
  const measure = workspaceMeasure(operations, result.performance);
  for (const { code, message } of operations.cleanupFailures ?? []) {
    if (!result.errors.some((error) => error.code === code && error.message === message)) {
      result.errors.push({ stage: "workspace-execution", code, message });
    }
  }
  if (context.signal?.aborted && !result.errors.some(({ code }) => code === "PROVIDER_CANCELLED")) {
    result.errors.push({ stage: "workspace-execution", code: "PROVIDER_CANCELLED", message: "Analysis was cancelled." });
  }
  for (const issue of deferredSymlinkIssues) {
    const checked = result.diagnostics.some((diagnostic) => diagnostic.ruleId === "STRUCTURE-003" &&
      diagnostic.location?.file === issue.field);
    if (!checked) result.errors.push({ stage: "workspace-discovery", ...issue });
  }
  try {
    const [after, observedAfter] = measure("fingerprint-after", () => [operations.fingerprint(root), operations.fingerprint(root, observedPaths)]);
    const toolchainBefore = result.toolchain ? seedDataFingerprint(result.toolchain) : null;
    const toolchainAfter = result.toolchain && describeToolchain ? seedDataFingerprint(measure("toolchain-after", () => describeToolchain.call(operations, { ...context, inventory: workspace, projects: discovered.projects }))) : null;
    const causes: NonNullable<WorkspaceReport["freshness"]["causes"]> = [];
    const add = (kind: typeof causes[number]["kind"]) => {
      if (!causes.some((cause) => cause.kind === kind)) causes.push({ kind, path: null });
    };
    if (before !== after) add("source");
    if (observedBefore === undefined || observedBefore !== observedAfter) add("observed-dependency");
    if (toolchainBefore !== toolchainAfter) add("toolchain");
    if (!(semanticObservation?.current() ?? true)) add("semantic");
    const unchanged = causes.length === 0;
    const stable = operations.finish?.(unchanged && !context.signal?.aborted && !result.errors.length, result.performance) ?? true;
    const cache = result.performance.cache;
    for (const kind of cache?.freshnessCauses ?? []) add(kind);
    if (stable !== true && !cache?.freshnessCauses?.length) add("cache-verification");
    const selectionAvailable = workspace.selection?.status !== "unavailable";
    if (!selectionAvailable) add("selection");
    const current = unchanged && stable === true && selectionAvailable;
    result.freshness = { status: observedBefore === undefined || stable === "unknown" || !selectionAvailable ? "unknown" : current ? "current" : "stale", fingerprint: before, observedFingerprint: after, dependenciesFingerprint: semanticFingerprint ? seedDataFingerprint([observedBefore, semanticFingerprint]) : observedBefore,
      ...(causes.length ? { causes } : {}),
      ...(result.toolchain ? { toolchainFingerprint: toolchainBefore, observedToolchainFingerprint: toolchainAfter } : {}) };
    if (!current) result.errors.push({ stage: "workspace-inputs", code: "stale-inputs", message: `Repository stability could not be established (${causes.map(({ kind }) => kind).join(", ")}). Paths unavailable. Run analysis again against stable inputs.` });
  } catch (error) {
    result.freshness = { status: "unknown", fingerprint: before, causes: [{ kind: "verification", path: null }] };
    result.errors.push({ stage: "workspace-inputs", code: "input-error", message: errorMessage(error) });
    result.errors.push({ stage: "workspace-inputs", code: "stale-inputs", message: "Repository stability could not be verified." });
  }
  const rawDiagnostics = result.diagnostics;
  measure("aggregation", () => {
    result.diagnostics = deduplicateDiagnostics(result.diagnostics).sort((a, b) =>
      `${a.location?.file ?? ""}:${String(a.location?.line ?? 0).padStart(8, "0")}:${a.ruleId}`.localeCompare(`${b.location?.file ?? ""}:${String(b.location?.line ?? 0).padStart(8, "0")}:${b.ruleId}`));
    result.summary = diagnosticsSummary(result.diagnostics);
    result.providerSummary = result.summary;
    const hasUnreviewedUnknowns = result.unknown.some((fact) => !fact.dynamicLoadReview);
    if (result.unknown.some((fact) => fact.dynamicLoadReview)) {
      result.limitations.push("Reviewed dynamic module loads retain unknown coverage. See /graph/unknown for the load sites and review reasons.");
    }
    result.ok = result.summary.errors === 0 && result.errors.length === 0 && !hasUnreviewedUnknowns;
    result.coverage = { apiVersion: "monoatlas.workspace-coverage/v1", repoWide: false,
      repositoryExecutors: result.execution.records.filter((record) => typeof record.owner === "string" ? record.owner === "repository" : record.owner?.kind === "repository"),
      owners: workspace.nodes.filter((node) => node.managed).map((node) => {
        const selectedOwner = scope.selectedWorkspaceIds.includes(node.id);
        const testingOwner = testingOwnerReference(node.owner);
        return { owner: node.owner, workspaceId: node.id, selected: selectedOwner, status: selectedOwner ? "selected" : "not-selected",
          declared: workspace.files.filter((file) => file.workspaceId === node.id).map((file) => file.path),
          records: result.execution.records.filter(({ owner }) => typeof owner === "string" ? owner === testingOwner :
            owner?.workspaceId === node.id || node.id === "$root" && owner?.kind === "repository") };
      }),
      excluded: workspace.excluded,
      ...(workspace.selection ? { selection: workspace.selection } : {}),
      description: "Coverage describes selected executors and observed files per owner; it is not a repository-wide architecture pass." };
    result.status = result.errors.length || result.summary.errors ? "error" : hasUnreviewedUnknowns ? "unknown" : !scope.full || result.limitations.length || result.execution.records.some((record) => record.status !== "completed" || record.scope.coverage === "unknown") ? "partial" : "observed";
  });
  mergeFixOutcome(result, execution.fix, context.signal);
  const report = fingerprintReport(operations, result);
  execution.preparedProviders?.record(report, rawDiagnostics);
  return report;
}
