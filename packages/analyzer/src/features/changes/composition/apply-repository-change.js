import { analyzeRepository } from "#src/features/analysis/composition/analysis.js";
import { executeRepositoryChangePlan } from "#src/features/changes/composition/change-execution.js";

/** Explicit invocation authorizes reviewed add-feature/API organization plans and repository check. */
export function applyRepositoryChangePlan(options = {}) {
  return executeRepositoryChangePlan({ ...options, verify: (root) => analyzeRepository({ root, command: "check", cacheDirectory: null, write: () => {}, writeOutput: () => {} }) });
}
