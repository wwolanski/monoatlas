import { discoverWorkspaceProjects } from "#src/features/analysis/projects.js";
import { observeMonorepoChange as observe } from "#src/features/changes/infrastructure/repository/monorepo-change-observation.js";

/** Compose TypeScript project discovery at the outer layer. */
export function observeMonorepoChange(root: string, parsedConfig: unknown, request: Parameters<typeof observe>[2]): ReturnType<typeof observe> {
  return observe(root, parsedConfig, request, { discoverWorkspaceProjects } as Parameters<typeof observe>[3]);
}
