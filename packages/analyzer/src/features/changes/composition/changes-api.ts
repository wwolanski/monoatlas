import type { ExecutionResult } from "#src/features/changes/application/execute-change-plan.types.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";
/** Applying a plan needs the analysis composition for post-write verification. */
export async function applyRepositoryChangePlan(options: { root?: string; plan?: ChangePlan; dryRun?: boolean } = {}): Promise<ExecutionResult> {
  const implementation = await import("#src/features/changes/composition/apply-repository-change.js");
  return implementation.applyRepositoryChangePlan(options);
}
