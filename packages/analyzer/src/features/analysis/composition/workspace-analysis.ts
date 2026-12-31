import { createRequire } from "node:module";

import { executeWorkspace, planWorkspace } from "#src/features/analysis/application/analyze-workspace.js";
import { finalizeWorkspace } from "#src/features/analysis/application/finalize-workspace.js";
import type { ProviderHandle, ProviderLaunch, ProviderReply, ProviderTask } from "#src/features/analysis/application/ports/out/types/provider-launch-port.js";
import type { PreparedProviders, Stage, WorkspaceContext, WorkspaceOperations, WorkspaceReply, WorkspaceReport } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { createRunProvider } from "#src/features/analysis/application/run-provider.js";
import type { WorkOptions } from "#src/features/analysis/application/work-attempt.types.js";
import { explainAnalysisEvidence } from "#src/features/analysis/composition/analysis-evidence.js";
import { describeAnalysisToolchain } from "#src/features/analysis/composition/analysis-toolchain.js";
import type { WorkspaceRuntime } from "#src/features/analysis/composition/analysis.types.js";
import { planIncrementalInputs } from "#src/features/analysis/composition/incremental-inputs.js";
import { discoverWorkspaceProjects } from "#src/features/analysis/composition/operations/projects.js";
import { runCachedProviders } from "#src/features/analysis/composition/provider-cache.js";
import type { CachedOutput, ScheduledTask } from "#src/features/analysis/composition/provider-cache.types.js";
import { matchesProviderObservations, recordProviderObservations } from "#src/features/analysis/composition/provider-observations.js";
import { scheduleProviderWork } from "#src/features/analysis/composition/workflow-state/work-scheduler.js";
import type { PreparedRepositoryWorkspace } from "#src/features/analysis/composition/workspace-analysis.types.js";
import { workspaceCache } from "#src/features/analysis/composition/workspace-cache.js";
import { runWorkspaceClientAnalysis } from "#src/features/analysis/composition/workspace-client-analysis.js";
import { runWorkspaceExtensionChecks } from "#src/features/analysis/composition/workspace-extension-checks.js";
import { runWorkspaceOwnerChecks } from "#src/features/analysis/composition/workspace-owner-checks.js";
import { uiAffectedPolicyContext } from "#src/features/analysis/composition/workspace-owner-ui-styles.js";
import { runWorkspacePackagePorts } from "#src/features/analysis/composition/workspace-package-ports.js";
import { buildProviderWorkPlan, partitionProviders } from "#src/features/analysis/composition/workspace-provider-plan.js";
import { runWorkspaceServerAnalysis } from "#src/features/analysis/composition/workspace-server-analysis.js";
import { runWorkspaceSystemAnalysis } from "#src/features/analysis/composition/workspace-system-analysis.js";
import { runWorkspaceTools } from "#src/features/analysis/composition/workspace-tools.js";
import type { EvidencePlan } from "#src/features/analysis/domain/evidence-plan.types.js";
import { matchesExpectedRecords, reduceAnalysisEvidence } from "#src/features/analysis/domain/evidence-reduction.js";
import type { AnalysisRunRecord } from "#src/features/analysis/domain/explain-run.types.js";
import { admittedWorkerCount, executionSettings } from "#src/features/analysis/domain/provider-capacity.js";
import { isProviderOutput } from "#src/features/analysis/domain/provider-protocol.js";
import type { AnalysisOptions } from "#src/features/analysis/domain/run-options.types.js";
import { identifyWork } from "#src/features/analysis/domain/work-plan.js";
import { lintFileObservationAdapter } from "#src/features/analysis/infrastructure/adapters/out/eslint/lint-file-observation-adapter.js";
import { startWorker } from "#src/features/analysis/infrastructure/adapters/out/repository/provider-pool-adapter.js";
import { checkWorkspaceGraph } from "#src/features/analysis/infrastructure/checks/workspace-graph.js";
import { createOperationCollector } from "#src/features/analysis/infrastructure/operation-contracts/collect.js";
import { measureAnalysisStage, fingerprintAnalysisEvidence } from "#src/features/analysis/infrastructure/repository/analysis-measurement.js";
import { checkResources } from "#src/features/analysis/infrastructure/repository/check-resources.js";
import { runWorkspaceTypecheckProject } from "#src/features/analysis/infrastructure/typescript/typecheck-project.js";
import { projectOwnerArchitectureChoices } from "#src/features/architecture/inspection.js";
import { validatePolicyEffectRegistry } from "#src/features/architecture/policies.js";
import { cacheDigest } from "#src/features/repository/cache.js";
import { readCodeGraphGitignore } from "#src/features/repository/observations.js";
import { createResolverContext, defaultImportFactsCacheDirectory } from "#src/features/repository/resolver.js";
import { observeSemanticPortTypes } from "#src/features/repository/typescript.js";
import { workspaceInputFingerprint } from "#src/features/repository/workspace.js";
import { runWorkspaceTestingProvider } from "#src/features/testing/workspace.js";

const workerURL = createRequire(import.meta.url).resolve("#src/features/analysis/composition/workspace-provider-worker.js");

type Resources = ReturnType<typeof checkResources>["resources"] & { capacity?: number };
type AnalysisCache = ReturnType<typeof workspaceCache>["cache"];
type Preparation = Parameters<NonNullable<WorkspaceOperations["prepareProviders"]>>[0];
type Response = ProviderReply & { performance?: Stage };

const providerOperations = {
  runTools: runWorkspaceTools,
  runClients: runWorkspaceClientAnalysis,
  runServers: runWorkspaceServerAnalysis,
  runSystem: runWorkspaceSystemAnalysis,
  runTesting: (context: Parameters<NonNullable<WorkspaceOperations["runTesting"]>>[0]) =>
    runWorkspaceTestingProvider(context as typeof context & Parameters<typeof runWorkspaceTestingProvider>[0]),
  runTypecheckProject: runWorkspaceTypecheckProject,
};
type LocalContext = Record<string, unknown> & { signal: AbortSignal; timeoutMs: number };
// The queue uses serializable descriptors. Restore the selected provider's
// concrete context only at the dispatch boundary.
function localOperation<Context extends object>(run: (context: Context) => unknown) {
  return (context: LocalContext) => run(context as LocalContext & Context);
}

const runProvider = createRunProvider<LocalContext, unknown>({
  runTools: localOperation(providerOperations.runTools),
  runClients: localOperation(providerOperations.runClients),
  runServers: localOperation(providerOperations.runServers),
  runSystem: localOperation(providerOperations.runSystem),
  runTesting: localOperation(providerOperations.runTesting),
  runTypecheckProject: localOperation(providerOperations.runTypecheckProject),
});

function expectedRecordsMatch(plan: EvidencePlan, task: ScheduledTask, output: CachedOutput) {
  if (!task.workId) return false;
  // Sparse producers commit their exact scopes. Project replies and providers
  // without a scope manifest must establish every planned subject directly.
  if (output.observation !== undefined) return matchesProviderObservations(task, output);
  let records = output?.execution ?? output?.records ?? (output?.record ? [output.record] : []);
  if (task.id === "typecheck-project") {
    const record = output?.record;
    if (!record || record.executor?.provider !== "typescript" ||
        record.ruleId !== undefined && record.ruleId !== "TYPECHECK-001") return false;
    records = [{ ...record, ruleId: "TYPECHECK-001" }];
  }
  return matchesExpectedRecords(plan, task.workId, records);
}

function localHandle({ task, signal, timeoutMs }: ProviderLaunch, invoke: typeof runProvider): ProviderHandle {
  const stages: Stage[] = [];
  const startedAtMs = performance.now();
  const promise = Promise.resolve().then(async () => {
    if (signal.aborted) throw new Error("Provider cancelled before dispatch.");
    const output = await measureAnalysisStage(task.id, () => invoke(task.id, { ...task.context, timeoutMs, signal }), stages);
    if (invoke === runProvider && !isProviderOutput(task.id, task.context, output)) {
      return { id: task.id, error: { code: "PROVIDER_PROTOCOL", message: "Invalid provider response." } };
    }
    return { id: task.id, output: recordProviderObservations(task.id, (task as ScheduledTask).context ?? {}, output), performance: { ...stages[0], startedAtMs } };
  }).catch((error: unknown) => ({ id: task.id, error: { code: "provider-error", message: error instanceof Error ? error.message : String(error) } }));
  return { promise, cleanup: promise.then(() => undefined), cancel() {} };
}

function prepareProviders(input: Preparation, cache: AnalysisCache, resources: Resources | undefined, runtime: WorkspaceRuntime): PreparedProviders {
  const { execution, tasks, identity, inputUnchanged, context } = input;
  const settings = executionSettings(execution);
  const { queue, collect, projectRecords } = partitionProviders(tasks, execution, resources);
  const capacity = admittedWorkerCount(settings);
  let refresh: ReturnType<typeof planIncrementalInputs>;
  if (cache) {
    try { refresh = planIncrementalInputs(cache, input, context, queue, capacity > 1); }
    catch {
      // Failed compiler observations must fall back to regular provider execution.
      for (const task of queue) { delete task.cacheInput; delete task.context.consumerProjectsIndex; delete task.context.previousLint; delete task.lintSnapshot; }
      cache.stats.bypassed.incremental = "unavailable-project-inputs";
    }
  }
  const { work, jobs, plan, planDigest, toolchainDigest } = buildProviderWorkPlan(input, queue, projectRecords, runtime.isolated);
  const { emit, runId, signal, supervisor, deadlineMs } = runtime;
  emit({ type: "PLAN_READY", planDigest, toolchainDigest, workCount: work.length,
    bindingCount: plan.bindings.length, budgets: settings });
  const eventIds: NonNullable<AnalysisRunRecord["eventIds"]> = { bindingIds: {}, evidenceIds: {}, assessments: {} };
  if (runtime.observed) {
    for (const event of explainAnalysisEvidence(plan)) {
      const id = emit(event);
      if (id && event.bindingIds?.length) eventIds.bindingIds[event.bindingIds[0]] = id;
    }
  }
  const provenance = new Map();
  const attempts: AnalysisRunRecord["attempts"][number][] = [];
  let leaseNumber = 0;
  const schedule = async (pending: ProviderTask[], launch: WorkOptions["launch"], slots: number) => {
    const results = await scheduleProviderWork({ tasks: pending, launch, capacity: slots, timeoutMs: settings.timeoutMs,
      signal, runId, deadlineMs, emit: event => emit(event) ?? "", inputUnchanged: () => inputUnchanged() && (!cache || cache.freshness() === "current"),
      nextLease: () => `L${++leaseNumber}` });
    for (const reply of results) {
      attempts.push({ workId: reply.workId, disposition: reply.disposition, attempts: reply.attempts,
        ...(reply.cacheHit && { producerId: reply.cacheHit.producerId }) });
      if (reply.cleanupError) runtime.cleanupFailures.push(reply.cleanupError);
      if (!reply.error) provenance.set(reply.workId, reply.cacheHit ?? { attempt: reply.attempts.length });
    }
    return results;
  };
  return {
    async execute(repository, extensions) {
      const collector: typeof runProvider = async (id, { signal }) => {
        await (id === "repository" ? repository() : extensions(signal));
        return {};
      };
      const collected = await schedule(work.slice(0, 2), (lease) => localHandle(lease, collector), 1);
      const failures = collected.filter(({ error }) => error);
      if (runtime.cleanupFailures.length) return failures as WorkspaceReply[];
      let scheduled = 0;
      const batch = (tasks: ScheduledTask[], slots: number, validated?: Promise<boolean>) => runCachedProviders({
        tasks, cache, identity, context,
        validateExpectedRecords: (task, output) => expectedRecordsMatch(plan, task, output),
        run: async (dispatch) => {
          const pending = dispatch.filter((task) => !task.cached);
          scheduled += pending.length;
          if (resources) Object.assign(resources, { capacity, tasks: queue.length, scheduled });
          if (identity) for (const { workId, bindingIds } of pending) emit({ type: "CACHE_MISS", workId, bindingIds });
          const replies = await schedule(dispatch, (lease) => runtime.isolated || execution !== undefined
            ? startWorker({ ...lease, settings, workerURL, supervisor }) : localHandle(lease, runProvider), slots);
          // The provisional keys used the previous compiler file lists. If
          // membership changed, never publish new results under those keys.
          if (validated && !await validated) for (const task of tasks) task.skipWrite = true;
          return replies;
        } });
      let responses: ProviderReply[];
      if (refresh) {
        const validated = refresh().catch(() => {
          if (cache) cache.stats.bypassed.incremental = "unavailable-project-inputs";
          for (const task of queue) if (task.context.toolPart === "packages") {
            delete task.cacheInput;
            delete task.context.consumerProjectsIndex;
          }
          return false;
        });
        const packages = queue.filter((task) => task.context.toolPart === "packages");
        const other = queue.filter((task) => task.context.toolPart !== "packages");
        const first = await batch(other, capacity - 1, validated);
        await validated;
        const second = await batch(packages, capacity);
        const results = new Map([...first, ...second].map((reply) => [reply.workId, reply]));
        responses = queue.map((task) => results.get(task.workId)!);
      } else responses = await batch(queue, capacity);
      return [...failures, ...collect(responses as Response[])] as WorkspaceReply[];
    },
    record(report, rawDiagnostics) {
      // The public report is already complete. Only observers consume the per-binding reduction.
      if (!runtime.observed && !runtime.record) return;
      const dispositions = new Map(attempts.map(({ workId, disposition }) => [workId, disposition]));
      const record = reduceAnalysisEvidence(plan, report, provenance, rawDiagnostics, dispositions);
      if (runtime.observed) {
        for (const event of explainAnalysisEvidence(plan, record)) {
          const eventId = emit(event);
          if (!eventId) continue;
          if (event.type === "EVIDENCE_COMMITTED" && event.evidenceIds?.length) eventIds.evidenceIds[event.evidenceIds[0]] = eventId;
          else if (event.bindingIds?.length) eventIds.assessments[event.bindingIds[0]] = eventId;
        }
      }
      runtime.record?.({ ...record, runId, jobs, attempts, planDigest, eventIds });
    },
  };
}

/** Bind the explicit application phases to the repository lifecycle. */
export function prepareRepositoryWorkspace(context: WorkspaceContext, onCheckResources: AnalysisOptions["onCheckResources"], runtime: WorkspaceRuntime): PreparedRepositoryWorkspace {
  const plan: { execution: NonNullable<AnalysisOptions["execution"]> & Required<Omit<NonNullable<AnalysisOptions["execution"]>, "timeoutMs">>; resources: Resources } | null = context.command === "check" && context.cacheDirectory !== null &&
    (context.execution === undefined || (context.execution && typeof context.execution === "object" && !Array.isArray(context.execution)))
    ? checkResources(context.execution) : null;
  if (plan) {
    context = { ...context, execution: plan.execution };
    onCheckResources?.({ ...plan.resources, capacity: admittedWorkerCount(plan.execution) }, context.config.tooling.tools.output.format);
  }
  const { cache, discover, observe, finish, providerIdentity } = workspaceCache(context);
  runtime.close = () => cache?.close();
  if (context.command === "check" && (!context.scope || String(context.scope.mode) === "full") && context.cacheDirectory === undefined) {
    context = { ...context, cacheDirectory: defaultImportFactsCacheDirectory(context.root) };
  }
  const operations: WorkspaceOperations = { discover, ...lintFileObservationAdapter, createResolverContext, finish, providerIdentity, cleanupFailures: runtime.cleanupFailures,
    fingerprint: (root, observedPaths = []) => workspaceInputFingerprint(root, observedPaths, context.config,
      { fileDigests: cache?.fileDigests, ignoredPaths: new Map<string, boolean>() }),
    discoverProjects: discoverWorkspaceProjects, observeSemanticPortTypes: (root, projects) => observeSemanticPortTypes(root, projects, cache),
    observe, evaluate: checkWorkspaceGraph, runOwnerChecks: runWorkspaceOwnerChecks, affectedPolicyContext: uiAffectedPolicyContext,
    readCodeGraphGitignore, createOperationCollector,
    ...providerOperations,
    prepareProviders: (request) => prepareProviders(request, cache, plan?.resources, runtime),
    runProviders: async ({ tasks, execution, signal }) => {
      const settings = executionSettings(execution);
      const identities = identifyWork(tasks.map(({id}) => ({id, context:{}})), "write", cacheDigest);
      return scheduleProviderWork({ tasks: tasks.map((task, index) => ({ ...task, context: { ...task.context }, ...identities[index] })), capacity: 1,
        timeoutMs: settings.timeoutMs, signal, runId: runtime.runId,
        launch: (lease) => runtime.isolated || execution !== undefined
          ? startWorker({ ...lease, settings, workerURL, supervisor: runtime.supervisor }) : localHandle(lease, runProvider) }) as Promise<WorkspaceReply[]>;
    },
    runExtensionChecks: runWorkspaceExtensionChecks,
    runPackagePorts: runWorkspacePackagePorts,
    measure: measureAnalysisStage, describeToolchain: describeAnalysisToolchain,
    validateExtensionRegistry: (registry) => validatePolicyEffectRegistry(undefined, registry),
    evidenceFingerprint: fingerprintAnalysisEvidence };
  const prepared = planWorkspace(operations, context);
  const project = (report: WorkspaceReport) => {
    if (plan?.resources.capacity) report.performance.resources = { ...plan.resources, capacity: plan.resources.capacity };
    const choices = projectOwnerArchitectureChoices({ applications: context.config.model.applications,
      packages: context.config.model.packages, config: context.config,
      authored: context.config.ownerConfigurationVersion === 2 || context.config.ownerConfigurationVersion === 3 });
    return { ...report, ownerChoices: { apiVersion: "monoatlas.owner-architecture-choices-report/v1",
      applications: choices.applications, packages: choices.packages } };
  };
  if (prepared.kind === "stopped") return { kind: "stopped", report: project(prepared.report) };
  return { kind: "ready", execute: () => executeWorkspace(operations, context, prepared),
    finalize: (execution) => project(finalizeWorkspace(operations, execution)) };
}
