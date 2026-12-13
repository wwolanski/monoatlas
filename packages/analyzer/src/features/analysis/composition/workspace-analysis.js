import { planWorkspace } from "#src/features/analysis/application/analyze-workspace.js";
import { createRunProvider } from "#src/features/analysis/application/ports/in/run-provider.js";
import { scheduleProviderWork } from "#src/features/analysis/application/work-scheduler.js";
import { explainAnalysisEvidence } from "#src/features/analysis/composition/analysis-evidence.js";
import { describeAnalysisToolchain } from "#src/features/analysis/composition/analysis-toolchain.js";
import { compileAnalysisEvidence } from "#src/features/analysis/composition/evidence-obligations.js";
import { runCachedProviders } from "#src/features/analysis/composition/provider-cache.js";
import { workspaceCache } from "#src/features/analysis/composition/workspace-cache.js";
import { runWorkspaceClientAnalysis } from "#src/features/analysis/composition/workspace-client-analysis.js";
import { runWorkspaceExtensionChecks } from "#src/features/analysis/composition/workspace-extension-checks.js";
import { runWorkspacePackagePorts } from "#src/features/analysis/composition/workspace-package-ports.js";
import { runWorkspaceServerAnalysis } from "#src/features/analysis/composition/workspace-server-analysis.js";
import { runWorkspaceSystemAnalysis } from "#src/features/analysis/composition/workspace-system-analysis.js";
import {
  combineWorkspaceToolOutputs,
  runWorkspaceTools,
  workspaceTypecheckOutput,
  workspaceTypecheckPlan,
  WORKSPACE_TOOL_PARTS,
} from "#src/features/analysis/composition/workspace-tools.js";
import { expectedRecordIds, matchesExpectedRecords, reduceAnalysisEvidence } from "#src/features/analysis/domain/evidence-reduction.js";
import { isProviderOutput } from "#src/features/analysis/domain/provider-protocol.js";
import { identifyWork } from "#src/features/analysis/domain/work-plan.js";
import { checkWorkspaceGraph } from "#src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js";
import { createOperationCollector } from "#src/features/analysis/infrastructure/adapters/out/operation-contracts/collect.js";
import { measureAnalysisStage, fingerprintAnalysisEvidence } from "#src/features/analysis/infrastructure/adapters/out/repository/analysis-measurement.js";
import { checkResources } from "#src/features/analysis/infrastructure/adapters/out/repository/check-resources.js";
import { admittedWorkerCount, executionSettings, startWorker, workspaceProviderCapacity } from "#src/features/analysis/infrastructure/adapters/out/repository/provider-pool.js";
import { runWorkspaceTypecheckProject } from "#src/features/analysis/infrastructure/adapters/out/typescript/typecheck-project.js";
import { discoverWorkspaceProjects } from "#src/features/analysis/infrastructure/adapters/out/typescript/workspace-projects.js";
import { projectOwnerArchitectureChoices } from "#src/features/architecture/inspection.js";
import { validatePolicyEffectRegistry } from "#src/features/architecture/policies.js";
import { cacheDigest } from "#src/features/repository/cache.js";
import { readCodeGraphGitignore } from "#src/features/repository/observations.js";
import { createResolverContext, defaultImportFactsCacheDirectory } from "#src/features/repository/resolver.js";
import { workspaceInputFingerprint } from "#src/features/repository/workspace.js";
import { runWorkspaceTestingProvider } from "#src/features/testing/workspace.js";

const workerURL = new URL("./workspace-provider-worker.js", import.meta.url);
const MIN_FILES_FOR_SECOND_PACKAGE_BATCH = 512;

function pooledStage(name, responses) {
  const stages = responses.map(({ performance }) => performance).filter((stage) => stage?.startedAtMs !== undefined);
  const durationMs = stages.length
    ? Math.max(...stages.map((stage) => stage.startedAtMs + stage.durationMs)) - Math.min(...stages.map((stage) => stage.startedAtMs)) : 0;
  return { name, durationMs, cpuUserMicros: null, cpuSystemMicros: null,
    maxRssKiB: Math.max(0, ...stages.map((stage) => stage.maxRssKiB ?? 0)) };
}

function ownerJobs(task, owners, count, fileCounts, analysisScope) {
  if (!task) return [];
  const selected = analysisScope && !analysisScope.full ? new Set(analysisScope.selectedWorkspaceIds) : null;
  const ownerIds = owners.map((owner) => owner.workspaceId ?? owner.owner?.workspaceId)
    .filter((id) => !selected || selected.has(id));
  const batches = Math.min(ownerIds.length, count);
  if (batches < 2) return [task];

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

function selectedFileCount(owners, fileCounts, analysisScope) {
  const selected = analysisScope && !analysisScope.full ? new Set(analysisScope.selectedWorkspaceIds) : null;
  return owners.reduce((count, owner) => {
    const workspaceId = owner.workspaceId ?? owner.owner?.workspaceId;
    return selected && !selected.has(workspaceId) ? count : count + (fileCounts.get(workspaceId) ?? 0);
  }, 0);
}

function ownerResponse(task, response) {
  const ids = task.context.ownerWorkspaceIds;
  if (!response.error || !ids) return response;
  return { ...response, error: { ...response.error, message: `${response.error.message} Workspaces: ${ids.join(", ")}.` } };
}

function batchStages(name, responses) {
  return [pooledStage(name, responses), ...responses.flatMap(({ performance }, index) =>
    performance ? [{ ...performance, name: `${name}:${index + 1}` }] : [])];
}

function clientResults(responses) {
  if (responses.length < 2) return responses;
  const completed = responses.flatMap(({ output }) => output ? [output] : []);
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
  runTesting: runWorkspaceTestingProvider,
  runTypecheckProject: runWorkspaceTypecheckProject,
};
const runProvider = createRunProvider(providerOperations);

function expectedRecordsMatch(plan, task, output) {
  let records = output?.execution ?? output?.records ?? (output?.record ? [output.record] : []);
  if (task.id === "typecheck-project") {
    const record = output?.record;
    if (!record || record.executor?.provider !== "typescript" ||
        record.ruleId !== undefined && record.ruleId !== "TYPECHECK-001") return false;
    records = [{ ...record, ruleId: "TYPECHECK-001" }];
  }
  return matchesExpectedRecords(plan, task.workId, records);
}

function localHandle({ task, signal, timeoutMs }, invoke) {
  const stages = [];
  const startedAtMs = performance.now();
  const promise = Promise.resolve().then(async () => {
    if (signal.aborted) throw new Error("Provider cancelled before dispatch.");
    const output = await measureAnalysisStage(task.id, () => invoke(task.id, { ...task.context, timeoutMs, signal }), stages);
    if (invoke === runProvider && !isProviderOutput(task.id, task.context, output)) {
      return { id: task.id, error: { code: "PROVIDER_PROTOCOL", message: "Invalid provider response." } };
    }
    return { id: task.id, output, performance: { ...stages[0], startedAtMs } };
  }).catch((error) => ({ id: task.id, error: { code: "provider-error", message: error.message } }));
  return { promise, cleanup: promise.then(() => undefined), cancel() {} };
}

function prepareProviders(input, cache, context, resources, runtime) {
  const { execution, tasks, identity, scope, inventory, projects, toolchain, before, dependencies, inputUnchanged } = input;
  const settings = executionSettings(execution);
  const { queue, collect, projectRecords } = partitionProviders(tasks, execution, resources);
  const work = [{ id: "repository", context: {} }, { id: "extensions", context: {} }, ...queue];
  const { config, command, eslintArgs } = context;
  const toolchainDigest = toolchain ? cacheDigest(JSON.stringify(toolchain)) : null;
  const fingerprint = cacheDigest(JSON.stringify([before, dependencies, toolchainDigest, command, eslintArgs,
    scope, config.model.fingerprint, settings.timeoutMs, settings.workerMemoryMb]));
  const jobs = identifyWork(work, fingerprint, cacheDigest);
  work.forEach((task, index) => Object.assign(task, jobs[index], { bindingIds: [],
    resourceClass: index < 2 || !(runtime.isolated || execution !== undefined) ? "provider" : "worker" }));
  const plan = compileAnalysisEvidence({ config, command, eslintArgs, inventory, scope, projects, toolchain, work, projectRecords });
  const byId = new Map(work.map((task) => [task.workId, task]));
  plan.bindings.forEach(({ workId, bindingId }) => {
    if (!workId) return;
    if (!byId.has(workId)) throw new TypeError("Binding has no corresponding provider job.");
    byId.get(workId).bindingIds.push(bindingId);
  });
  queue.forEach((task) => {
    task.context = { ...task.context, expectedRecordIds: expectedRecordIds(plan, task.workId) };
  });
  const { emit, runId, signal, supervisor, deadlineMs } = runtime;
  const planDigest = cacheDigest(JSON.stringify([jobs, plan.bindings.map(({ bindingId }) => bindingId)]));
  emit({ type: "PLAN_READY", planDigest, toolchainDigest, workCount: work.length,
    bindingCount: plan.bindings.length, budgets: settings });
  const eventIds = { bindingIds: {}, evidenceIds: {}, assessments: {} };
  if (runtime.observed) {
    for (const event of explainAnalysisEvidence(plan)) eventIds.bindingIds[event.bindingIds[0]] = emit(event);
  }
  const provenance = new Map();
  const attempts = [];
  const capacity = admittedWorkerCount(settings);
  let leaseNumber = 0;
  const schedule = async (pending, launch, slots) => {
    const results = await scheduleProviderWork({ tasks: pending, launch, capacity: slots, timeoutMs: settings.timeoutMs,
      signal, runId, deadlineMs, emit, inputUnchanged: () => inputUnchanged() && (!cache || cache.freshness() === "current"),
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
      const collector = async (id, { signal }) => {
        await (id === "repository" ? repository() : extensions(signal));
        return {};
      };
      const collected = await schedule(work.slice(0, 2), (lease) => localHandle(lease, collector), 1);
      const failures = collected.filter(({ error }) => error);
      if (runtime.cleanupFailures.length) return failures;
      const responses = await runCachedProviders({ tasks: queue, cache, identity, context,
        validateExpectedRecords: (task, output) => expectedRecordsMatch(plan, task, output),
        run: (dispatch) => {
          const pending = dispatch.filter((task) => !task.cached);
          if (resources) Object.assign(resources, { capacity, tasks: queue.length, scheduled: pending.length });
          if (identity) for (const { workId, bindingIds } of pending) emit({ type: "CACHE_MISS", workId, bindingIds });
          return schedule(dispatch, (lease) => runtime.isolated || execution !== undefined
            ? startWorker({ ...lease, settings, workerURL, supervisor }) : localHandle(lease, runProvider), capacity);
        } });
      return [...failures, ...collect(responses)];
    },
    record(report, rawDiagnostics) {
      const record = reduceAnalysisEvidence(plan, report, provenance, rawDiagnostics);
      if (runtime.observed) {
        for (const event of explainAnalysisEvidence(plan, record)) {
          const eventId = emit(event);
          if (event.type === "EVIDENCE_COMMITTED") eventIds.evidenceIds[event.evidenceIds[0]] = eventId;
          else if (event.bindingIds.length) eventIds.assessments[event.bindingIds[0]] = eventId;
        }
      }
      runtime.record({ ...record, runId, jobs, attempts, planDigest, eventIds });
    },
  };
}

function clientTasks(task, applications, analysisScope, counts) {
  if (!task) return [];
  const selected = analysisScope && !analysisScope.full ? new Set(analysisScope.selectedWorkspaceIds) : null;
  const jobs = applications.filter(({ profile }) => profile?.id === "react-client").flatMap((app) => {
    const id = app.workspaceId ?? app.owner.workspaceId;
    if (selected && !selected.has(id)) return [];
    return ["native", "lint"].map((clientPart) => ({
      id: task.id, weight: counts.get(id) ?? 0,
      context: { ...task.context, ownerWorkspaceIds: [id], clientPart },
    }));
  });
  return jobs.length ? jobs : [task];
}

function partitionProviders(tasks, execution, resources) {
  const tools = tasks.find(({ id }) => id === "tools");
  if (!tools || tools.context.eslintArgs.includes("--fix") || !["check", "typecheck"].includes(tools.context.command)) {
    return { queue: tasks, collect: (responses) => responses };
  }
  const { context } = tools;
  const providers = new Map(tasks.map((task) => [task.id, task]));
  const plan = workspaceTypecheckPlan(context);
  const typecheckJobs = (plan?.jobs ?? []).map((job) => ({ id: "typecheck-project", context: { root: context.root, job, timeoutMs: context.timeoutMs } }));
  const { root, config, inventory, projects, timeoutMs, command, eslintArgs, analysisScope, toolchain, extensionPath } = context;
  const toolContext = { root, config, inventory, projects, timeoutMs, command, eslintArgs, analysisScope, toolchain, extensionPath };
  const toolTasks = new Map(WORKSPACE_TOOL_PARTS.map(({ id: toolPart }) =>
    [toolPart, { id: "tools", context: { ...toolContext, toolPart } }]));
  const clients = providers.get("clients");
  const capacity = workspaceProviderCapacity(execution);
  const fileCounts = new Map();
  for (const { workspaceId } of inventory.files) fileCounts.set(workspaceId, (fileCounts.get(workspaceId) ?? 0) + 1);
  const { applications, packages } = config.model;
  const clientJobs = context.command === "check" ? clientTasks(clients, applications, analysisScope, fileCounts) : [clients].filter(Boolean);
  let packageJobs = [toolTasks.get("packages")];
  // Stable owner groups let a warm check reuse work even when free RAM fluctuates.
  const batchCapacity = resources?.automatic.includes("concurrency")
    ? Math.max(1, Math.min(resources.processors - 1, 12)) : capacity;
  if (context.command === "check" && batchCapacity > 1) {
    const packageFiles = selectedFileCount(packages, fileCounts, analysisScope);
    const applicationFiles = selectedFileCount(applications, fileCounts, analysisScope);
    const packageDominated = packageFiles >= MIN_FILES_FOR_SECOND_PACKAGE_BATCH && packageFiles > applicationFiles;
    const packageBatches = packageDominated ? batchCapacity : Math.ceil(batchCapacity / 2);
    packageJobs = ownerJobs(packageJobs[0], packages, packageBatches, fileCounts, analysisScope);
  }
  const bySize = (a, b) => (b.weight ?? 0) - (a.weight ?? 0) ||
    Number(b.context.clientPart === "lint") - Number(a.context.clientPart === "lint");
  const [firstClient, ...remainingClients] = clientJobs.toSorted(bySize);
  const [firstPackage, ...remainingPackages] = packageJobs.toSorted(bySize);
  const [nextOwner, ...remainingOwners] = [...remainingClients, ...remainingPackages].sort(bySize);
  // Give the longest owner analyses priority so server and testing work can overlap their tail.
  const queue = [firstClient, firstPackage, providers.get("servers"), nextOwner,
    providers.get("testing-static"), ...remainingOwners, toolTasks.get("lint"), toolTasks.get("knip"), ...typecheckJobs,
    providers.get("system")].filter(Boolean);
  for (const task of queue) {
    if (task.id === "clients" || task.id === "system") task.context = { ...task.context, graph: undefined };
  }
  const collect = (responses) => {
    const responseByTask = new Map(queue.map((task, index) => [task, ownerResponse(task, responses[index])]));
    const projectResults = typecheckJobs.map((task) => responseByTask.get(task));
    const packageResults = packageJobs.map((task) => responseByTask.get(task));
    const toolResults = [];
    const completedTools = [];
    if (plan) {
      const output = workspaceTypecheckOutput(plan, projectResults);
      const stages = projectResults.map((response) => response.performance).filter(Boolean);
      output.performance.stages.push(...stages, pooledStage("tools:typecheck", projectResults));
      completedTools.push(output);
    }
    const failedTools = [];
    for (const { id, errorId } of [...WORKSPACE_TOOL_PARTS].sort((left, right) => left.resultOrder - right.resultOrder)) {
      const partResults = id === "packages" ? packageResults : [responseByTask.get(toolTasks.get(id))];
      for (const response of partResults) {
        toolResults.push(response);
        if (response.error) failedTools.push({ ...response, id: errorId });
        else completedTools.push(response.output);
      }
    }
    const output = combineWorkspaceToolOutputs(completedTools);
    if (packageResults.length > 1) {
      output.performance.stages = output.performance.stages.filter(({ name }) => name !== "tools:packages");
      output.performance.stages.push(...batchStages("tools:packages", packageResults));
    }
    const combined = { id: "tools", output, performance: pooledStage("tools", [...toolResults, ...projectResults]) };
    return tasks.flatMap((task) => {
      if (task === tools) return [combined, ...failedTools];
      if (task === clients) return clientResults(clientJobs.map((job) => responseByTask.get(job)));
      return [responseByTask.get(task)];
    });
  };
  return { queue, collect, projectRecords: plan?.records };
}

/** Prepare and return the workspace execution plan.
 * @param {import("#src/features/analysis/application/workspace-contracts.js").WorkspaceContext} context
 * @param {import("#src/features/analysis/domain/run-options.js").AnalysisOptions["onCheckResources"]} onCheckResources
 * @param {{runId: string, signal: AbortSignal, deadlineMs?: number, supervisor?: import("#src/features/analysis/domain/run-options.js").AnalysisOptions["supervisor"], observed: boolean, isolated: boolean, emit: (event: import("#src/features/analysis/domain/run-types.js").RunObservation) => string | undefined, record: (record: import("#src/features/analysis/domain/explain-run.js").AnalysisRunRecord) => void, cleanupFailures: {code: string, message: string}[], close?: () => void}} runtime
 * @returns {Promise<import("#src/features/analysis/application/workspace-contracts.js").WorkspacePlan | import("#src/features/analysis/application/workspace-contracts.js").WorkspaceReport>}
 */
export function prepareRepositoryWorkspace(context, onCheckResources, runtime) {
  const plan = context.command === "check" && context.cacheDirectory !== null &&
    (context.execution === undefined || (context.execution && typeof context.execution === "object" && !Array.isArray(context.execution)))
    ? checkResources(context.execution) : null;
  if (plan) {
    context = { ...context, execution: plan.execution };
    onCheckResources?.({ ...plan.resources, capacity: admittedWorkerCount(plan.execution) }, context.config.tooling.tools.output.format);
  }
  const { cache, discover, observe, finish, providerIdentity } = workspaceCache(context);
  runtime.close = () => cache?.close();
  if (context.command === "check" && (!context.scope || context.scope.mode === "full") && context.cacheDirectory === undefined) {
    context = { ...context, cacheDirectory: defaultImportFactsCacheDirectory(context.root) };
  }
  return planWorkspace({ discover, createResolverContext, finish, providerIdentity, cleanupFailures: runtime.cleanupFailures,
    fingerprint: (root, observedPaths = []) => workspaceInputFingerprint(root, observedPaths, context.config),
    discoverProjects: discoverWorkspaceProjects, observe, evaluate: checkWorkspaceGraph,
    readCodeGraphGitignore, createOperationCollector,
    ...providerOperations,
    prepareProviders: (request) => prepareProviders(request, cache, context, plan?.resources, runtime),
    runProviders: async ({ tasks, execution, signal }) => {
      const settings = executionSettings(execution);
      const identities = identifyWork(tasks, "write", cacheDigest);
      return scheduleProviderWork({ tasks: tasks.map((task, index) => ({ ...task, ...identities[index] })), capacity: 1,
        timeoutMs: settings.timeoutMs, signal, runId: runtime.runId,
        launch: (lease) => runtime.isolated || execution !== undefined
          ? startWorker({ ...lease, settings, workerURL, supervisor: runtime.supervisor }) : localHandle(lease, runProvider) });
    },
    runExtensionChecks: runWorkspaceExtensionChecks,
    runPackagePorts: runWorkspacePackagePorts,
    measure: measureAnalysisStage, describeToolchain: describeAnalysisToolchain,
    validateExtensionRegistry: (registry) => validatePolicyEffectRegistry(undefined, registry),
    evidenceFingerprint: fingerprintAnalysisEvidence }, context).then((prepared) => {
    const project = (report) => {
      if (plan?.resources.capacity) report.performance.resources = plan.resources;
      const choices = projectOwnerArchitectureChoices({ applications: context.config.model.applications,
        packages: context.config.model.packages, config: context.config,
        authored: context.config.ownerConfigurationVersion === 2 });
      return { ...report, ownerChoices: { apiVersion: "monoatlas.owner-architecture-choices-report/v1",
        applications: choices.applications, packages: choices.packages } };
    };
    return prepared.execute ? { execute: prepared.execute, finalize: () => project(prepared.finalize()) } : project(prepared);
  });
}
