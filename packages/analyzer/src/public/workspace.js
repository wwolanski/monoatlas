export { ensureCustomRulesScaffold } from "#src/infrastructure/workspace/scaffold.js";
export { loadWorkspaceCustomization } from "#src/infrastructure/extensions/load-extension.js";
export { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";
export { seedWorkspace } from "#src/composition/seed-workspace.js";
export { proposeWorkspaceAdoption } from "#src/composition/workspace-adoption.js";
export { syncWorkspace } from "#src/infrastructure/workspace/sync-workspace.js";
export { planRepositoryChange, validateRepositoryChangePlan, saveRepositoryChangePlan } from "#src/composition/change-planning.js";
export { recoverRepositoryChangePlan } from "#src/composition/change-execution.js";
