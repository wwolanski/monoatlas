import { createRequire } from "node:module";

import { planWorkspace } from "#src/features/analysis/application/analyze-workspace.js";
import type { ProviderHandle, ProviderLaunch, ProviderReply, ProviderTask } from "#src/features/analysis/application/ports/out/types/provider-launch-port.js";
import type { PreparedProviders, ProviderContext, ProviderOutput, Stage, WorkspaceContext, WorkspaceOperations, WorkspacePlan, WorkspaceReply, WorkspaceReport, WorkspaceScope, WorkspaceTask } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { createRunProvider } from "#src/features/analysis/application/run-provider.js";
import type { WorkOptions } from "#src/features/analysis/application/work-attempt.types.js";
import { explainAnalysisEvidence } from "#src/features/analysis/composition/analysis-evidence.js";
import { describeAnalysisToolchain } from "#src/features/analysis/composition/analysis-toolchain.js";
import type { WorkspaceRuntime } from "#src/features/analysis/composition/analysis.types.js";
import { compileAnalysisEvidence } from "#src/features/analysis/composition/evidence-obligations.js";
import { planIncrementalInputs } from "#src/features/analysis/composition/incremental-inputs.js";
import { discoverWorkspaceProjects } from "#src/features/analysis/composition/operations/projects.js";
import { runCachedProviders } from "#src/features/analysis/composition/provider-cache.js";
import type { CachedOutput, ScheduledTask } from "#src/features/analysis/composition/provider-cache.types.js";
import { matchesProviderObservations, recordProviderObservations } from "#src/features/analysis/composition/provider-observations.js";
import { scheduleProviderWork } from "#src/features/analysis/composition/workflow-state/work-scheduler.js";
import { workspaceCache } from "#src/features/analysis/composition/workspace-cache.js";
import { runWorkspaceClientAnalysis } from "#src/features/analysis/composition/workspace-client-analysis.js";
import { runWorkspaceExtensionChecks } from "#src/features/analysis/composition/workspace-extension-checks.js";
import { runWorkspaceOwnerChecks } from "#src/features/analysis/composition/workspace-owner-checks.js";
import { runWorkspacePackagePorts } from "#src/features/analysis/composition/workspace-package-ports.js";
import { runWorkspaceServerAnalysis } from "#src/features/analysis/composition/workspace-server-analysis.js";
import { runWorkspaceSystemAnalysis } from "#src/features/analysis/composition/workspace-system-analysis.js";
import { combineWorkspaceToolOutputs, runWorkspaceTools, workspaceTypecheckOutput, workspaceTypecheckPlan, WORKSPACE_TOOL_PARTS } from "#src/features/analysis/composition/workspace-tools.js";
import type { ToolOutput } from "#src/features/analysis/composition/workspace-tools.types.js";
import type { EvidencePlan } from "#src/features/analysis/domain/evidence-plan.types.js";
import { expectedRecordIds, matchesExpectedRecords, reduceAnalysisEvidence } from "#src/features/analysis/domain/evidence-reduction.js";
import type { AnalysisRunRecord } from "#src/features/analysis/domain/explain-run.types.js";
import { admittedWorkerCount, executionSettings, workspaceProviderCapacity } from "#src/features/analysis/domain/provider-capacity.js";
import { isProviderOutput } from "#src/features/analysis/domain/provider-protocol.js";
import type { AnalysisOptions } from "#src/features/analysis/domain/run-options.types.js";
import { identifyWork } from "#src/features/analysis/domain/work-plan.js";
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
const MIN_FILES_FOR_SECOND_PACKAGE_BATCH = 512;

type Resources = ReturnType<typeof checkResources>["resources"] & { capacity?: number };
type AnalysisCache = ReturnType<typeof workspaceCache>["cache"];
type Preparation = Parameters<NonNullable<WorkspaceOperations["prepareProviders"]>>[0];
type Applications = WorkspaceContext["config"]["model"]["applications"];
type Owners = readonly { workspaceId: string; owner?: { kind: string; workspaceId?: string } }[];
type Response = ProviderReply & { performance?: Stage };
type Scheduled = ScheduledTask & { workId: string; bindingIds: string[] };

function pooledStage(name: string, responses: Response[]) {
  const stages = responses.map(({ performance }) => performance).filter((stage): stage is Stage & { startedAtMs: number; durationMs: number } => stage?.startedAtMs !== undefined && stage.durationMs !== undefined);
  const durationMs = stages.length
    ? Math.max(...stages.map((stage) => stage.startedAtMs + stage.durationMs)) - Math.min(...stages.map((stage) => stage.startedAtMs)) : 0;
  return { name, durationMs, cpuUserMicros: null, cpuSystemMicros: null,
    maxRssKiB: Math.max(0, ...stages.map((stage) => stage.maxRssKiB ?? 0)) };
}

function ownerJobs(task: ScheduledTask | undefined, owners: Owners, count: number, fileCounts: Map<string, number>, analysisScope?: WorkspaceScope): ScheduledTask[] {
  if (!task) return [];
  const selected = analysisScope && !analysisScope.full ? new Set(analysisScope.selectedWorkspaceIds) : null;
  const ownerIds = owners.map((owner) => owner.workspaceId ?? owner.owner?.workspaceId)
    .filter((id) => !selected || selected.has(id));
  const batches = Math.min(ownerIds.length, count);
  if (!batches) return [task];

  const weights = ownerIds.map((id) => Math.max(1, fileCounts.get(id) ?? 0));
  let remainingWeight = weights.reduce((sum, size) => sum + size, 0);
  let start = 0;
  // Keep contiguous batches so diagnostics can be read back in owner order.
  return Array.from({ length: batches }, (_, index) => {
    const remaining = batches - index;
    const target = remainingWeight / remaining;
    const last = ownerIds.length - remaining + 1;
    let end = start + 1;
    let weight = weights[start];
    while (end < last && (remaining === 1 || weight + weights[end] / 2 < target)) weight += weights[end++];
    const ownerWorkspaceIds = ownerIds.slice(start, end);
    start = end;
    remainingWeight -= weight;
    return { ...task, weight, context: { ...task.context, ownerWorkspaceIds } };
  });
}

function selectedFileCount(owners: Owners, fileCounts: Map<string, number>, analysisScope?: WorkspaceScope) {
  const selected = analysisScope && !analysisScope.full ? new Set(analysisScope.selectedWorkspaceIds) : null;
  return owners.reduce((count, owner) => {
    const workspaceId = owner.workspaceId ?? owner.owner?.workspaceId;
    return selected && !selected.has(workspaceId) ? count : count + (fileCounts.get(workspaceId) ?? 0);
  }, 0);
}

function ownerResponse(task: ScheduledTask, response: Response) {
  const ids = task.context.ownerWorkspaceIds;
  if (!response.error || !ids) return response;
  return { ...response, error: { ...response.error, message: `${response.error.message} Workspaces: ${ids.join(", ")}.` } };
}

function batchStages(name: string, responses: Response[]) {
  return [pooledStage(name, responses), ...responses.flatMap(({ performance }, index) =>
    performance ? [{ ...performance, name: `${name}:${index + 1}` }] : [])];
}

function clientResults(responses: Response[]) {
  if (responses.length < 2) return responses;
  const completed = responses.flatMap(({ output }) => output ? [output as ProviderOutput] : []);
  const [performance, ...stages] = batchStages("clients", responses);
  return [{
    id: "clients", performance,
    output: {
      diagnostics: completed.flatMap(({ diagnostics }) => diagnostics),
      errors: completed.flatMap(({ errors }) => errors),
      execution: completed.flatMap(({ execution }) => execution),
      performance: { stages },
    },
  }, ...responses.flatMap(({ id, error }) => error ? [{ id, error }] : [])];
}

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

function prepareProviders(input: Preparation, cache: AnalysisCache, context: WorkspaceContext, resources: Resources | undefined, runtime: WorkspaceRuntime): PreparedProviders {
  const { execution, tasks, identity, scope, inventory, projects, toolchain, before, dependencies, semanticFingerprint, inputUnchanged } = input;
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
  const work = [{ id: "repository", context: {} }, { id: "extensions", context: {} }, ...queue] as Scheduled[];
  const { config, command, eslintArgs = [] } = context;
  const toolchainDigest = toolchain ? cacheDigest(JSON.stringify(toolchain)) : null;
  const fingerprint = cacheDigest(JSON.stringify([before, dependencies, semanticFingerprint, toolchainDigest, command, eslintArgs,
    scope, config.model.fingerprint, settings.timeoutMs, settings.workerMemoryMb]));
  const jobs = identifyWork(work, fingerprint, cacheDigest);
  work.forEach((task, index) => Object.assign(task, jobs[index], { bindingIds: [],
    resourceClass: index < 2 || !(runtime.isolated || execution !== undefined) ? "provider" : "worker" }));
  const plan = compileAnalysisEvidence({ config: config as WorkspaceContext["config"] & Parameters<typeof compileAnalysisEvidence>[0]["config"], command, eslintArgs, inventory, scope, projects, toolchain, work, projectRecords });
  const byId = new Map(work.map((task) => [task.workId, task]));
  plan.bindings.forEach(({ workId, bindingId }) => {
    if (!workId) return;
    if (!byId.has(workId)) throw new TypeError("Binding has no corresponding provider job.");
    byId.get(workId)!.bindingIds.push(bindingId);
  });
  queue.forEach((task) => {
    task.context = { ...task.context, expectedRecordIds: expectedRecordIds(plan, task.workId!) };
  });
  const { emit, runId, signal, supervisor, deadlineMs } = runtime;
  const planDigest = cacheDigest(JSON.stringify([jobs, plan.bindings.map(({ bindingId }) => bindingId)]));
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

function clientTasks(task: ScheduledTask | undefined, applications: Applications, analysisScope: WorkspaceScope | undefined, counts: Map<string, number>): ScheduledTask[] {
  if (!task) return [];
  const selected = analysisScope && !analysisScope.full ? new Set(analysisScope.selectedWorkspaceIds) : null;
  const jobs = applications.filter(({ profile }) => profile?.id === "react-client").flatMap((app) => {
    const id = app.workspaceId;
    if (selected && !selected.has(id)) return [];
    return ["native", "lint"].map((clientPart) => ({
      id: task.id, weight: counts.get(id) ?? 0,
      context: { ...task.context, ownerWorkspaceIds: [id], clientPart },
    }));
  });
  return jobs.length ? jobs : [task];
}

function partitionProviders(input: WorkspaceTask[], execution: AnalysisOptions["execution"], resources?: Resources) {
  const tasks: ScheduledTask[] = input.map(({ id, context }) => ({ id, context: { ...context } }));
  const tools = tasks.find(({ id }) => id === "tools");
  if (!tools || (tools.context.eslintArgs as string[]).includes("--fix") || !["check", "typecheck"].includes(tools.context.command ?? "")) {
    return { queue: tasks, collect: (responses: Response[]) => responses };
  }
  const context = tools.context as ScheduledTask["context"] & ProviderContext;
  const providers = new Map(tasks.map((task) => [task.id, task]));
  const plan = workspaceTypecheckPlan(context);
  const typecheckJobs = (plan?.jobs ?? []).map((job) => ({ id: "typecheck-project", context: { root: context.root, job, timeoutMs: context.timeoutMs } }));
  const { root, config, inventory, projects, timeoutMs, command, eslintArgs, analysisScope, toolchain, extensionPath, semanticPortTypes } = context;
  const toolContext = { root, config, inventory, projects, timeoutMs, command, eslintArgs, analysisScope, toolchain, extensionPath, semanticPortTypes };
  const toolTasks = new Map(WORKSPACE_TOOL_PARTS.map(({ id: toolPart }) =>
    [toolPart, { id: "tools", context: { ...toolContext, toolPart } }]));
  const clients = providers.get("clients");
  const capacity = workspaceProviderCapacity(execution);
  const fileCounts = new Map<string, number>();
  for (const { workspaceId } of inventory.files) fileCounts.set(workspaceId, (fileCounts.get(workspaceId) ?? 0) + 1);
  const { applications, packages } = config.model;
  const clientJobs = context.command === "check" ? clientTasks(clients, applications, analysisScope, fileCounts) : clients ? [clients] : [];
  let packageJobs: ScheduledTask[] = [toolTasks.get("packages")!];
  // Stable owner groups let a warm check reuse work even when free RAM fluctuates.
  const batchCapacity = resources?.automatic.includes("concurrency")
    ? Math.max(1, Math.min(resources.processors - 1, 12)) : capacity;
  if (context.command === "check") {
    const packageFiles = selectedFileCount(packages, fileCounts, analysisScope);
    const applicationFiles = selectedFileCount(applications, fileCounts, analysisScope);
    const packageDominated = packageFiles >= MIN_FILES_FOR_SECOND_PACKAGE_BATCH && packageFiles > applicationFiles;
    const packageBatches = packageDominated ? batchCapacity : Math.ceil(batchCapacity / 2);
    // Every batch builds a TypeScript consumer index over the same projects.
    // Bound replication on large hosts while preserving parallel lint work.
    packageJobs = ownerJobs(packageJobs[0], packages, projects.length ? Math.min(packageBatches, 4) : packageBatches, fileCounts, analysisScope);
  }
  const bySize = (a: ScheduledTask, b: ScheduledTask) => (b.weight ?? 0) - (a.weight ?? 0) ||
    Number(b.context.clientPart === "lint") - Number(a.context.clientPart === "lint");
  const [firstClient, ...remainingClients] = clientJobs.toSorted(bySize);
  const [firstPackage, ...remainingPackages] = packageJobs.toSorted(bySize);
  const [nextOwner, ...remainingOwners] = [...remainingClients, ...remainingPackages].sort(bySize);
  // Give the longest owner analyses priority so server and testing work can overlap their tail.
  const queue: ScheduledTask[] = [firstClient, firstPackage, providers.get("servers"), nextOwner,
    providers.get("testing-static"), ...remainingOwners, toolTasks.get("lint"), toolTasks.get("knip"), ...typecheckJobs,
    providers.get("system")].filter((task) => task !== undefined);
  for (const task of queue) {
    if (task.id === "clients" || task.id === "system") task.context = { ...task.context, graph: undefined };
  }
  const collect = (responses: Response[]) => {
    const responseByTask = new Map(queue.map((task, index) => [task, ownerResponse(task, responses[index])]));
    const responseFor = (task: ScheduledTask) => responseByTask.get(task)!;
    const projectResults = typecheckJobs.map((task) => responseFor(task));
    const packageResults = packageJobs.map((task) => responseFor(task));
    const toolResults = [];
    const completedTools: ToolOutput[] = [];
    if (plan) {
      const output = workspaceTypecheckOutput(plan, projectResults as Parameters<typeof workspaceTypecheckOutput>[1]);
      const stages = projectResults.map((response) => response.performance).filter((stage) => stage !== undefined);
      output.performance.stages.push(...stages, pooledStage("tools:typecheck", projectResults));
      completedTools.push(output);
    }
    const failedTools: Response[] = [];
    for (const { id, errorId } of [...WORKSPACE_TOOL_PARTS].sort((left, right) => left.resultOrder - right.resultOrder)) {
      const partResults = id === "packages" ? packageResults : [responseFor(toolTasks.get(id)!)];
      for (const response of partResults) {
        toolResults.push(response);
        if (response.error) failedTools.push({ ...response, id: errorId });
        else completedTools.push(response.output as ToolOutput);
      }
    }
    const output = combineWorkspaceToolOutputs(completedTools);
    if (packageResults.length > 1) {
      output.performance.stages = output.performance.stages.filter(({ name }) => name !== "tools:packages");
      output.performance.stages.push(...batchStages("tools:packages", packageResults));
    }
    const combined = { id: "tools", output, performance: pooledStage("tools", [...toolResults, ...projectResults]) };
    return tasks.flatMap<unknown>((task) => {
      if (task === tools) return [combined, ...failedTools];
      if (task === clients) return clientResults(clientJobs.map((job) => responseFor(job)));
      return [responseFor(task)];
    });
  };
  return { queue, collect, projectRecords: plan?.records };
}

/** Prepare and return the workspace execution plan.
 */
export function prepareRepositoryWorkspace(context: WorkspaceContext, onCheckResources: AnalysisOptions["onCheckResources"], runtime: WorkspaceRuntime): Promise<WorkspacePlan | WorkspaceReport> {
  const plan: { execution: NonNullable<AnalysisOptions["execution"]> & Required<Omit<NonNullable<AnalysisOptions["execution"]>, "timeoutMs">>; resources: Resources } | null = context.command === "check" && context.cacheDirectory !== null &&
    (context.execution === undefined || (context.execution && typeof context.execution === "object" && !Array.isArray(context.execution)))
    ? checkResources(context.execution) : null;
  if (plan) {
    context = { ...context, execution: plan.execution };
    onCheckResources?.({ ...plan.resources, capacity: admittedWorkerCount(plan.execution) }, context.config.tooling.tools.output.format);
  }
  const { cache, discover, observe, finish, providerIdentity } = workspaceCache(context);
  const fingerprintMemo = { fileDigests: cache?.fileDigests, ignoredPaths: new Map<string, boolean>() };
  runtime.close = () => cache?.close();
  if (context.command === "check" && (!context.scope || String(context.scope.mode) === "full") && context.cacheDirectory === undefined) {
    context = { ...context, cacheDirectory: defaultImportFactsCacheDirectory(context.root) };
  }
  return planWorkspace({ discover, createResolverContext, finish, providerIdentity, cleanupFailures: runtime.cleanupFailures,
    fingerprint: (root, observedPaths = []) => workspaceInputFingerprint(root, observedPaths, context.config, fingerprintMemo),
    discoverProjects: discoverWorkspaceProjects, observeSemanticPortTypes, observe, evaluate: checkWorkspaceGraph, runOwnerChecks: runWorkspaceOwnerChecks,
    readCodeGraphGitignore, createOperationCollector,
    ...providerOperations,
    prepareProviders: (request) => prepareProviders(request, cache, context, plan?.resources, runtime),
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
    evidenceFingerprint: fingerprintAnalysisEvidence }, context).then((prepared) => {
    const project = (report: WorkspaceReport) => {
      if (plan?.resources.capacity) report.performance.resources = { ...plan.resources, capacity: plan.resources.capacity };
      const choices = projectOwnerArchitectureChoices({ applications: context.config.model.applications,
        packages: context.config.model.packages, config: context.config,
        authored: context.config.ownerConfigurationVersion === 2 || context.config.ownerConfigurationVersion === 3 });
      return { ...report, ownerChoices: { apiVersion: "monoatlas.owner-architecture-choices-report/v1",
        applications: choices.applications, packages: choices.packages } };
    };
    return prepared.execute ? { execute: () => prepared.execute(), finalize: () => project(prepared.finalize()) } : project(prepared);
  });
}
