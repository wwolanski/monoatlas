import { analyzeWorkspace } from "#src/application/analysis/analyze-workspace.js";
import { discoverWorkspaceInventory, workspaceInputFingerprint } from "#src/infrastructure/repository/workspace-inventory.js";
import { observeWorkspaceImports } from "#src/infrastructure/repository/workspace-imports.js";
import { defaultImportFactsCacheDirectory } from "#src/infrastructure/repository/import-facts-cache.js";
import { checkWorkspaceGraph } from "#src/infrastructure/repository/checks/workspace-graph.js";
import { discoverWorkspaceProjects } from "#src/infrastructure/typescript/workspace-projects.js";
import { resolveConsumerTypeScript } from "#src/infrastructure/typescript/consumer-compiler.js";
import {
  combineWorkspaceToolOutputs,
  runWorkspaceTools,
  workspaceTypecheckOutput,
  workspaceTypecheckPlan,
  WORKSPACE_TOOL_PARTS,
} from "#src/composition/workspace-tools.js";
import { runWorkspaceClientAnalysis } from "#src/composition/workspace-client-analysis.js";
import { runWorkspaceServerAnalysis } from "#src/composition/workspace-server-analysis.js";
import { runWorkspaceSystemAnalysis } from "#src/composition/workspace-system-analysis.js";
import { runWorkspaceTestingAnalysis } from "#src/composition/workspace-testing-analysis.js";
import { runWorkspaceProviderPool } from "#src/infrastructure/repository/provider-pool.js";
import { measureAnalysisStage, fingerprintAnalysisEvidence } from "#src/infrastructure/repository/analysis-measurement.js";
import { describeAnalysisToolchain } from "#src/infrastructure/repository/analysis-toolchain.js";
import { validatePolicyEffectRegistry } from "#src/composition/policy-effects.js";
import { runWorkspaceExtensionChecks } from "#src/composition/workspace-extension-checks.js";
import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";

function pooledStage(name, responses) {
  const stages = responses.map(({ performance }) => performance).filter((stage) => stage?.startedAtMs !== undefined);
  const durationMs = stages.length
    ? Math.max(...stages.map((stage) => stage.startedAtMs + stage.durationMs)) - Math.min(...stages.map((stage) => stage.startedAtMs)) : 0;
  return { name, durationMs, cpuUserMicros: null, cpuSystemMicros: null,
    maxRssKiB: Math.max(0, ...stages.map((stage) => stage.maxRssKiB ?? 0)) };
}

async function runPlannedProviders({ tasks, execution, signal }) {
  const tools = tasks.find(({ id }) => id === "tools");
  if (!tools || tools.context.eslintArgs.includes("--fix") || !["check", "typecheck"].includes(tools.context.command)) {
    return runWorkspaceProviderPool({ tasks, execution, signal });
  }
  const { context } = tools;
  const otherProviders = tasks.filter(({ id }) => id !== "tools");
  const plan = workspaceTypecheckPlan(context);
  const typecheckJobs = (plan?.jobs ?? []).map((job) => ({ id: "typecheck-project", context: { root: context.root, job, timeoutMs: context.timeoutMs } }));
  const { root, config, inventory, projects, timeoutMs, command, eslintArgs, analysisScope, toolchain, extensionPath } = context;
  const toolContext = { root, config, inventory, projects, timeoutMs, command, eslintArgs, analysisScope, toolchain, extensionPath };
  const toolTasks = WORKSPACE_TOOL_PARTS.map(({ id: toolPart }) => ({ id: "tools", context: { ...toolContext, toolPart } }));
  // Start package analysis before lint analysis where the admission budget permits it.
  const queue = [...otherProviders.slice(0, 1), ...toolTasks, ...typecheckJobs, ...otherProviders.slice(1)];
  const responses = await runWorkspaceProviderPool({ tasks: queue, execution, signal });
  const start = Math.min(otherProviders.length, 1);
  const toolResults = new Map(WORKSPACE_TOOL_PARTS.map(({ id }, index) => [id, responses[start + index]]));
  const projectResults = responses.slice(start + WORKSPACE_TOOL_PARTS.length, start + WORKSPACE_TOOL_PARTS.length + typecheckJobs.length);
  const independentResults = [...responses.slice(0, start), ...responses.slice(start + WORKSPACE_TOOL_PARTS.length + typecheckJobs.length)];
  const completedTools = [];
  if (plan) {
    const output = workspaceTypecheckOutput(plan, projectResults);
    const stages = projectResults.map((response) => response.performance).filter(Boolean);
    output.performance.stages.push(...stages, pooledStage("tools:typecheck", projectResults));
    completedTools.push(output);
  }
  const failedTools = [];
  for (const { id, errorId } of [...WORKSPACE_TOOL_PARTS].sort((left, right) => left.resultOrder - right.resultOrder)) {
    const response = toolResults.get(id);
    if (response.error) failedTools.push({ ...response, id: errorId });
    else completedTools.push(response.output);
  }
  const combined = { id: "tools", output: combineWorkspaceToolOutputs(completedTools), performance: pooledStage("tools", [...toolResults.values(), ...projectResults]) };
  return tasks.flatMap(({ id }) => id === "tools" ? [combined, ...failedTools] : [independentResults.shift()]);
}

export function analyzeRepositoryWorkspace(context) {
  if (context.command === "check" && (!context.scope || context.scope.mode === "full") && context.cacheDirectory === undefined) {
    context = { ...context, cacheDirectory: defaultImportFactsCacheDirectory(context.root) };
  }
  return analyzeWorkspace({ discover: discoverWorkspaceInventory, createResolverContext,
    fingerprint: (root, observedPaths = []) => workspaceInputFingerprint(root, observedPaths, context.config),
    discoverProjects: discoverWorkspaceProjects, observe: observeWorkspaceImports, evaluate: checkWorkspaceGraph,
    runTools: runWorkspaceTools, runClients: runWorkspaceClientAnalysis, runServers: runWorkspaceServerAnalysis,
    runSystem: runWorkspaceSystemAnalysis, runProviders: runPlannedProviders,
    runTesting: runWorkspaceTestingAnalysis,
    runExtensionChecks: runWorkspaceExtensionChecks,
    measure: measureAnalysisStage, describeToolchain: (input) => describeAnalysisToolchain({ ...input, resolveTypeScript: resolveConsumerTypeScript }),
    validateExtensionRegistry: (registry) => validatePolicyEffectRegistry(undefined, registry),
    evidenceFingerprint: fingerprintAnalysisEvidence }, context);
}
