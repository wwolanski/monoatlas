export { ensureCustomRulesScaffold } from "#src/features/seed/infrastructure/adapters/out/workspace/scaffold.js";
export { loadWorkspaceCustomization } from "#src/features/analysis/infrastructure/adapters/out/extensions/load-extension.js";
export { resolveRepositoryRoot } from "#src/features/repository/infrastructure/adapters/out/repository-root.js";
export { seedWorkspace } from "#src/features/seed/composition/seed-workspace.js";
export { proposeWorkspaceAdoption } from "#src/features/changes/composition/workspace-adoption.js";
export { syncWorkspace } from "#src/features/seed/infrastructure/adapters/out/workspace/sync-workspace.js";
export { planRepositoryChange, validateRepositoryChangePlan, saveRepositoryChangePlan } from "#src/features/changes/composition/change-planning.js";
export { recoverRepositoryChangePlan } from "#src/features/changes/composition/change-execution.js";
