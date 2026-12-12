import { discoverWorkspaceProjects } from "#src/features/analysis/infrastructure/adapters/out/typescript/workspace-projects.js";
import { observeMonorepoChange as observe } from "#src/features/changes/infrastructure/adapters/out/repository/monorepo-change-observation.js";

/** Compose TypeScript project discovery at the outer layer. */
export function observeMonorepoChange(root, parsedConfig, request) {
  return observe(root, parsedConfig, request, { discoverWorkspaceProjects });
}
