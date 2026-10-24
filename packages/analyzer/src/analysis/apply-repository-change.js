import { analyzeRepository } from "#src/composition/analysis.js";
import { executeRepositoryChangePlan } from "#src/workspace/execute-change-plan.js";

/** Explicit invocation authorizes reviewed add-feature/API organization plans and repository check. */
export function applyRepositoryChangePlan(options = {}) {
  return executeRepositoryChangePlan({ ...options, verify: (root) => analyzeRepository({ root, command: "check", write: () => {}, writeOutput: () => {} }) });
}
