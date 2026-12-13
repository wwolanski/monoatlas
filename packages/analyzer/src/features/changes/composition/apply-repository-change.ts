import { analyzeRepository } from "#src/features/analysis/index.js";
import type { ExecutionResult } from "#src/features/changes/application/execute-change-plan.types.js";
import { executeRepositoryChangePlan } from "#src/features/changes/composition/change-execution.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";

/** Explicit invocation authorizes reviewed add-feature/API organization plans and repository check. */
export function applyRepositoryChangePlan(options: { root?: string; plan?: ChangePlan; dryRun?: boolean } = {}): Promise<ExecutionResult> {
  return executeRepositoryChangePlan({ ...options, verify: (root) => analyzeRepository({ root, command: "check", cacheDirectory: null, write: () => {}, writeOutput: () => {} }) });
}
