import { errorMessage, observeReadInputs, observeWorkspace } from "#src/features/analysis/application/observe-workspace.js";
import type { ProviderContext, WorkspaceContext, WorkspaceOperations, WorkspaceReport, WorkspaceTask } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { workspaceProviders } from "#src/features/analysis/application/ports/out/workspace-providers-port.js";
import type { Measure, WorkspaceReadObservation } from "#src/features/analysis/application/workspace-observation.types.js";
import type { ReadyWorkspace, StoppedWorkspace, WorkspaceReadPlan } from "#src/features/analysis/application/workspace-plan.types.js";
import { seedDataFingerprint } from "#src/features/architecture/primitives.js";

type Performance = WorkspaceReport["performance"];
type PlanningOperations = Parameters<typeof observeWorkspace>[0] & Parameters<typeof observeReadInputs>[0] &
  Pick<WorkspaceOperations, "measure" | "providerIdentity" | "prepareProviders" | "runTesting" | "runTools" | "runClients" | "runServers" | "runSystem">;

type WorkspacePreparation = StoppedWorkspace | ReadyWorkspace;

export function workspaceMeasure(operations: Pick<WorkspaceOperations, "measure">, performance: Performance): Measure {
  return (name, operation) => operations.measure ? operations.measure(name, operation, performance.stages) : operation();
}

export function prepareWorkspacePlan(operations: PlanningOperations, context: WorkspaceContext): WorkspacePreparation {
  const performance: Performance = { apiVersion: "monoatlas.analysis-performance/v1", stages: [], counts: {}, inputFingerprint: null,
    memoryMetric: "Per-process lifetime maxRSS in KiB; CPU excludes descendants. Provider reservations and heap caps do not bound aggregate process-tree RSS." };
  const measure = workspaceMeasure(operations, performance);
  const observed = observeWorkspace(operations, context, measure);
  if (observed.kind === "stopped") return { ...observed, performance };
  const observation = observed.observation;
  const { workspace, graph, scope, discovered, executionToolchain } = observation;
  const { lintFiles } = observation;
  const providerInventory = lintFiles ? { ...workspace, files: workspace.files.filter((file) => lintFiles.has(file.path)) } : workspace;
  if (context.eslintArgs?.includes("--fix")) {
    if (observation.errors.length) return { kind: "stopped", data: observation, performance };
    return { kind: "ready", plan: { kind: "fix", observation, performance, groups: ["tools", "clients"], context: { ...context, inventory: providerInventory,
      graph, projects: discovered.projects, toolchain: executionToolchain, timeoutMs: context.execution?.timeoutMs, analysisScope: scope } } };
  }
  performance.counts = { files: workspace.files.length, workspaces: workspace.nodes.length,
    edges: graph.edges.length, projects: discovered.projects.length };
  performance.inputFingerprint = observation.before;
  return prepareReadPlan(operations, context, observeReadInputs(operations, context, observation, measure), performance, providerInventory);
}

function prepareReadPlan(operations: PlanningOperations, context: WorkspaceContext, observation: WorkspaceReadObservation,
  performance: Performance, providerInventory: typeof observation.workspace): WorkspacePreparation {
  const { workspace, graph, scope, discovered, selected, before, observedBefore, observedPaths, semanticObservation, executionToolchain, toolchain } = observation;
  const { extension, ...providerContext } = context;
  const semanticFingerprint = semanticObservation?.fingerprint;
  const baseContext: ProviderContext = { ...providerContext, extensionRegistry: extension?.registry ?? context.extensionRegistry ?? {},
    inventory: providerInventory, graph, projects: discovered.projects, semanticPortTypes: semanticObservation?.types,
    timeoutMs: context.execution?.timeoutMs, toolchain: executionToolchain, analysisScope: scope };
  const testingContext: WorkspaceReadPlan["testingContext"] = selected && operations.runTesting && (context.config.testingSystem ?? context.config.model?.testingSystem)
    ? { root: context.root, config: context.config, inventory: workspace, graph, scope, cacheDirectory: context.cacheDirectory } : null;
  const tasks: WorkspaceTask[] = workspaceProviders(operations).map(([id]) => ({ id, context: { ...baseContext } }));
  if (testingContext) tasks.unshift({ id: "testing-static", context: testingContext });
  const identity = operations.providerIdentity?.({ scope, dependencies: observedBefore, semanticFingerprint, toolchain: executionToolchain });
  const request = { execution: context.execution, signal: context.signal, tasks, identity };
  let prepared: ReadyWorkspace["preparedProviders"];
  if (operations.prepareProviders) {
    try {
      prepared = operations.prepareProviders({ ...request, context, scope, graph, inventory: workspace,
        projects: discovered.projects, toolchain: executionToolchain, dependencies: observedBefore, semanticFingerprint, before,
        inputUnchanged: () => Boolean(observedBefore) && operations.fingerprint(context.root) === before &&
          operations.fingerprint(context.root, observedPaths) === observedBefore &&
          (!toolchain || Boolean(operations.describeToolchain && seedDataFingerprint(toolchain) === seedDataFingerprint(operations.describeToolchain({
            ...context, inventory: workspace, projects: discovered.projects })))) });
    } catch (error) {
      return { kind: "stopped", data: { ...observation, errors: [...observation.errors,
        { stage: "workspace-execution", code: "invalid-execution", message: errorMessage(error) }] }, performance };
    }
  }
  return { kind: "ready", plan: { kind: "read", observation, performance, baseContext, testingContext, request }, preparedProviders: prepared };
}
