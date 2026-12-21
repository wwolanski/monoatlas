import type { ProviderReply } from "#src/features/analysis/application/ports/out/types/provider-launch-port.js";
import type { ProviderContext, ProviderOutput, Stage, WorkspaceContext, WorkspaceOperations, WorkspaceScope, WorkspaceTask } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { compileAnalysisEvidence } from "#src/features/analysis/composition/evidence-obligations.js";
import type { ScheduledTask } from "#src/features/analysis/composition/provider-cache.types.js";
import { combineWorkspaceToolOutputs, workspaceTypecheckOutput, workspaceTypecheckPlan, WORKSPACE_TOOL_PARTS } from "#src/features/analysis/composition/workspace-tools.js";
import type { ToolOutput } from "#src/features/analysis/composition/workspace-tools.types.js";
import { expectedRecordIds } from "#src/features/analysis/domain/evidence-reduction.js";
import { executionSettings, workspaceProviderCapacity } from "#src/features/analysis/domain/provider-capacity.js";
import type { AnalysisOptions } from "#src/features/analysis/domain/run-options.types.js";
import { identifyWork } from "#src/features/analysis/domain/work-plan.js";
import type { checkResources } from "#src/features/analysis/infrastructure/repository/check-resources.js";
import { cacheDigest } from "#src/features/repository/cache.js";

const MIN_FILES_FOR_SECOND_PACKAGE_BATCH = 512;
type Resources = ReturnType<typeof checkResources>["resources"] & { capacity?: number };
type Preparation = Parameters<NonNullable<WorkspaceOperations["prepareProviders"]>>[0];
type Applications = WorkspaceContext["config"]["model"]["applications"];
type Owners = readonly { workspaceId: string; owner?: { kind: string; workspaceId?: string } }[];
type Response = ProviderReply & { performance?: Stage };
type Scheduled = ScheduledTask & { workId: string; bindingIds: string[] };
interface ProviderPartition {
  queue: ScheduledTask[];
  collect: (responses: Response[]) => Response[];
  projectRecords?: NonNullable<ReturnType<typeof workspaceTypecheckPlan>>["records"];
}
interface ProviderWorkPlan {
  work: Scheduled[];
  jobs: ReturnType<typeof identifyWork>;
  plan: ReturnType<typeof compileAnalysisEvidence>;
  planDigest: string;
  toolchainDigest: string | null;
}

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

export function partitionProviders(input: WorkspaceTask[], execution: AnalysisOptions["execution"], resources?: Resources): ProviderPartition {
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
    return tasks.flatMap<Response>((task) => {
      if (task === tools) return [combined, ...failedTools];
      if (task === clients) return clientResults(clientJobs.map((job) => responseFor(job)));
      return [responseFor(task)];
    });
  };
  return { queue, collect, projectRecords: plan?.records };
}

export function buildProviderWorkPlan(input: Preparation, queue: ScheduledTask[],
  projectRecords: ProviderPartition["projectRecords"], isolated: boolean): ProviderWorkPlan {
  const { execution, scope, inventory, projects, toolchain, before, dependencies, semanticFingerprint, context } = input;
  const settings = executionSettings(execution);
  const work = [{ id: "repository", context: {} }, { id: "extensions", context: {} }, ...queue] as Scheduled[];
  const { config, command, eslintArgs = [] } = context;
  const toolchainDigest = toolchain ? cacheDigest(JSON.stringify(toolchain)) : null;
  const fingerprint = cacheDigest(JSON.stringify([before, dependencies, semanticFingerprint, toolchainDigest, command, eslintArgs,
    scope, config.model.fingerprint, settings.timeoutMs, settings.workerMemoryMb]));
  const jobs = identifyWork(work, fingerprint, cacheDigest);
  work.forEach((task, index) => Object.assign(task, jobs[index], { bindingIds: [],
    resourceClass: index < 2 || !(isolated || execution !== undefined) ? "provider" : "worker" }));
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
  const planDigest = cacheDigest(JSON.stringify([jobs, plan.bindings.map(({ bindingId }) => bindingId)]));
  return { work, jobs, plan, planDigest, toolchainDigest };
}
