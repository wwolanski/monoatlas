export { ensureCustomRulesScaffold, syncWorkspace } from "#src/features/seed/workspace.js";
export { loadWorkspaceCustomization } from "#src/features/analysis/extensions.js";
export { resolveRepositoryRoot } from "#src/features/repository/index.js";
export { observeRepositorySelection } from "#src/features/repository/selection.js";
export type { PathSelectionDecision, PathSelectionRule, RepositorySelection, RepositorySelectionOptions, RepositorySelectionStatus, RepositorySelectionSummary } from "#src/features/repository/selection.js";
export { seedWorkspace } from "#src/features/seed/node.js";
export {
  planRepositoryChange, proposeWorkspaceAdoption, recoverRepositoryChangePlan, saveRepositoryChangePlan,
  validateRepositoryChangePlan,
} from "#src/features/changes/workspace.js";
