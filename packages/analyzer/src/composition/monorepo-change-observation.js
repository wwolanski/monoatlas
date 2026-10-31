import { observeMonorepoChange as observe } from "#src/infrastructure/repository/monorepo-change-observation.js";
import { discoverWorkspaceProjects } from "#src/infrastructure/typescript/workspace-projects.js";

/** Compose TypeScript project discovery at the outer layer. */
export function observeMonorepoChange(root, parsedConfig, request) {
  return observe(root, parsedConfig, request, { discoverWorkspaceProjects });
}
