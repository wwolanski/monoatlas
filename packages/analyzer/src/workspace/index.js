export { ensureCustomRulesScaffold } from "#src/infrastructure/workspace/scaffold.js";
export { loadWorkspaceCustomization } from "#src/infrastructure/extensions/load-extension.js";
export { resolveRepositoryRoot } from "#src/workspace/repository-root.js";
export { seedWorkspace } from "#src/workspace/seed-workspace.js";
export { syncWorkspace } from "#src/workspace/sync-workspace.js";
export { planRepositoryChange, validateRepositoryChangePlan, saveRepositoryChangePlan } from "#src/workspace/plan-repository-change.js";
export { recoverRepositoryChangePlan } from "#src/workspace/execute-change-plan.js";
