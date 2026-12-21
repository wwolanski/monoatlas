import { executeFixPlan, executeReadPlan } from "#src/features/analysis/application/execute-workspace.js";
import { finalizeStoppedWorkspace, finalizeWorkspace } from "#src/features/analysis/application/finalize-workspace.js";
import type { WorkspaceContext, WorkspaceOperations, WorkspaceReport } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { WorkspaceExecutionResult } from "#src/features/analysis/application/workspace-execution.types.js";
import { prepareWorkspacePlan } from "#src/features/analysis/application/workspace-plan.js";
import type { ReadyWorkspace } from "#src/features/analysis/application/workspace-plan.types.js";

type PlanningResult = { kind: "stopped"; report: WorkspaceReport } | ReadyWorkspace;

/** Validate and observe inputs, then select work without executing any checks or writes. */
export function planWorkspace(operations: WorkspaceOperations, context: WorkspaceContext): PlanningResult {
  const prepared = prepareWorkspacePlan(operations, context);
  return prepared.kind === "stopped" ? { kind: "stopped", report: finalizeStoppedWorkspace(operations, context, prepared) } : prepared;
}

/** A write plan has one execution, followed by a fresh observation and the ordinary read plan. */
export async function executeWorkspace(operations: WorkspaceOperations, context: WorkspaceContext, ready: ReadyWorkspace): Promise<WorkspaceExecutionResult> {
  const { plan, preparedProviders } = ready;
  if (plan.kind === "read") return executeReadPlan(operations, context, plan, preparedProviders);
  const fix = await executeFixPlan(operations, plan);
  if (fix.interrupted || context.signal?.aborted) {
    const stopped = { kind: "stopped" as const, performance: plan.performance, data: { ...plan.observation,
      errors: [...plan.observation.errors, { stage: "workspace-execution", code: "PROVIDER_CANCELLED", message: "Analysis was cancelled." }] } };
    return { kind: "stopped", context, stopped, fix };
  }
  if (!operations.createResolverContext) throw new TypeError("operations.createResolverContext is not a function");
  const readContext = { ...context, eslintArgs: (context.eslintArgs ?? []).filter((argument) => argument !== "--fix"),
    resolverContext: operations.createResolverContext() };
  const read = prepareWorkspacePlan(operations, readContext);
  if (read.kind === "stopped") return { kind: "stopped", context: readContext, stopped: read, fix };
  if (read.plan.kind !== "read") throw new TypeError("Autofix reporting requires a read plan.");
  return { ...await executeReadPlan(operations, readContext, read.plan, read.preparedProviders), fix };
}

/** Direct callers use the same operations as the repository lifecycle. */
export async function analyzeWorkspace(operations: WorkspaceOperations, context: WorkspaceContext): Promise<WorkspaceReport> {
  const planned = planWorkspace(operations, context);
  if (planned.kind === "stopped") return planned.report;
  const execution = await executeWorkspace(operations, context, planned);
  return finalizeWorkspace(operations, execution);
}
