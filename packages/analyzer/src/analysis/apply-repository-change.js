import { analyzeRepository } from "#src/analysis/analyze-repository.js";
import { executeRepositoryChangePlan } from "#src/workspace/execute-change-plan.js";

/** Explicit invocation authorizes only the reviewed add-feature plan and repository check. */
export function applyRepositoryChangePlan(options = {}) {
  return executeRepositoryChangePlan({ ...options, verify: (root) => analyzeRepository({ root, command: "check", write: () => {}, writeOutput: () => {} }) });
}
