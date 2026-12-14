import { discoverWorkspaceProjects } from "#src/features/analysis/projects.js";
import type { PlanningServices } from "#src/features/changes/application/planning-services.types.js";
import { observeMonorepoChange as observe } from "#src/features/changes/infrastructure/repository/monorepo-change-observation.js";

/** Compose TypeScript project discovery at the outer layer. */
export function observeMonorepoChange(root: string, parsedConfig: unknown, request: Parameters<PlanningServices["observeMonorepoChange"]>[2]): ReturnType<PlanningServices["observeMonorepoChange"]> & { verification: { commands: string[] } } {
  return observe(root, parsedConfig, request, { discoverWorkspaceProjects } as Parameters<typeof observe>[3]);
}
