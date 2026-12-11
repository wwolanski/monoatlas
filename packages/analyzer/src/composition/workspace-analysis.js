import { analyzeWorkspace } from "#src/application/analysis/analyze-workspace.js";
import { describeAnalysisToolchain } from "#src/composition/analysis-toolchain.js";
import { projectOwnerArchitectureChoices } from "#src/composition/owner-architecture-choices.js";
import { validatePolicyEffectRegistry } from "#src/composition/policy-effects.js";
import { runWorkspaceClientAnalysis } from "#src/composition/workspace-client-analysis.js";
import { runWorkspaceExtensionChecks } from "#src/composition/workspace-extension-checks.js";
import { runWorkspaceServerAnalysis } from "#src/composition/workspace-server-analysis.js";
import { runWorkspaceSystemAnalysis } from "#src/composition/workspace-system-analysis.js";
import { runWorkspaceTestingProvider } from "#src/composition/workspace-testing-analysis.js";
import {
  combineWorkspaceToolOutputs,
  runWorkspaceTools,
  workspaceTypecheckOutput,
  workspaceTypecheckPlan,
  WORKSPACE_TOOL_PARTS,
} from "#src/composition/workspace-tools.js";
import { measureAnalysisStage, fingerprintAnalysisEvidence } from "#src/infrastructure/repository/analysis-measurement.js";
import { readCodeGraphGitignore } from "#src/infrastructure/repository/checks/codegraph-source-index.js";
import { checkWorkspaceGraph } from "#src/infrastructure/repository/checks/workspace-graph.js";
import { defaultImportFactsCacheDirectory } from "#src/infrastructure/repository/file-facts-cache.js";
import { runWorkspaceProviderPool, workspaceProviderCapacity } from "#src/infrastructure/repository/provider-pool.js";
import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";
import { observeWorkspaceImports } from "#src/infrastructure/repository/workspace-imports.js";
import { discoverWorkspaceInventory, workspaceInputFingerprint } from "#src/infrastructure/repository/workspace-inventory.js";
import { discoverWorkspaceProjects } from "#src/infrastructure/typescript/workspace-projects.js";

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

async function runPlannedProviders({ tasks, execution, signal }) {
  const tools = tasks.find(({ id }) => id === "tools");
  if (!tools || tools.context.eslintArgs.includes("--fix") || !["check", "typecheck"].includes(tools.context.command)) {
    return runWorkspaceProviderPool({ tasks, execution, signal, workerURL });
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
  let clientJobs = clients ? [clients] : [];
  let packageJobs = [toolTasks.get("packages")];
  if (context.command === "check" && capacity > 1) {
    const fileCounts = new Map();
    for (const { workspaceId } of inventory.files) fileCounts.set(workspaceId, (fileCounts.get(workspaceId) ?? 0) + 1);
    const { applications, packages } = config.model;
    if (capacity > 2) {
      clientJobs = ownerJobs(clients, applications.filter(({ profile }) => profile?.id === "react-client"),
        capacity, fileCounts, analysisScope);
    }
    const packageFiles = selectedFileCount(packages, fileCounts, analysisScope);
    const applicationFiles = selectedFileCount(applications, fileCounts, analysisScope);
    const packageDominated = packageFiles >= MIN_FILES_FOR_SECOND_PACKAGE_BATCH && packageFiles > applicationFiles;
    const packageBatches = packageDominated ? capacity : Math.ceil(capacity / 2);
    packageJobs = ownerJobs(packageJobs[0], packages, packageBatches, fileCounts, analysisScope);
  }
  const bySize = (a, b) => (b.weight ?? 0) - (a.weight ?? 0);
  const [firstClient, ...remainingClients] = clientJobs.toSorted(bySize);
  const [firstPackage, ...remainingPackages] = packageJobs.toSorted(bySize);
  const [nextOwner, ...remainingOwners] = [...remainingClients, ...remainingPackages].sort(bySize);
  // Give the longest owner analyses priority so server and testing work can overlap their tail.
  const queue = [firstClient, firstPackage, providers.get("servers"), nextOwner,
    providers.get("testing-static"), ...remainingOwners, toolTasks.get("lint"), toolTasks.get("knip"), ...typecheckJobs,
    providers.get("system")].filter(Boolean);
  const responses = await runWorkspaceProviderPool({ tasks: queue, execution, signal, workerURL });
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
}

export function analyzeRepositoryWorkspace(context) {
  if (context.command === "check" && (!context.scope || context.scope.mode === "full") && context.cacheDirectory === undefined) {
    context = { ...context, cacheDirectory: defaultImportFactsCacheDirectory(context.root) };
  }
  return analyzeWorkspace({ discover: discoverWorkspaceInventory, createResolverContext,
    fingerprint: (root, observedPaths = []) => workspaceInputFingerprint(root, observedPaths, context.config),
    discoverProjects: discoverWorkspaceProjects, observe: observeWorkspaceImports, evaluate: checkWorkspaceGraph,
    readCodeGraphGitignore,
    runTools: runWorkspaceTools, runClients: runWorkspaceClientAnalysis, runServers: runWorkspaceServerAnalysis,
    runSystem: runWorkspaceSystemAnalysis, runProviders: runPlannedProviders,
    runTesting: runWorkspaceTestingProvider,
    runExtensionChecks: runWorkspaceExtensionChecks,
    measure: measureAnalysisStage, describeToolchain: describeAnalysisToolchain,
    validateExtensionRegistry: (registry) => validatePolicyEffectRegistry(undefined, registry),
    evidenceFingerprint: fingerprintAnalysisEvidence }, context).then((report) => {
      const choices = projectOwnerArchitectureChoices({ applications: context.config.model.applications,
        packages: context.config.model.packages, config: context.config,
        authored: context.config.ownerConfigurationVersion === 2 });
      return { ...report, ownerChoices: { apiVersion: "monoatlas.owner-architecture-choices-report/v1",
        applications: choices.applications, packages: choices.packages } };
    });
}
