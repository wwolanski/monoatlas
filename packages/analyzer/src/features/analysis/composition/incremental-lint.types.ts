import type { runWorkspaceClientLint } from "#src/features/analysis/infrastructure/eslint/workspace-client-lint.js";

export type Lint = ReturnType<typeof runWorkspaceClientLint>;
export type LintGroups = Map<string, Lint>;
export interface PreviousLint { groups: LintGroups; changed: Set<string> }
