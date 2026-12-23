import type { RepositoryModel } from "#src/features/architecture/index.js";

export interface InventoryPathConfig {
  model?: RepositoryModel;
  workspaces?: RepositoryModel["workspaces"];
  tooling?: {
    ignores?: readonly string[];
    respectGitignore?: boolean;
    tools?: { knip?: { config?: string | null }; typecheck?: { projects?: readonly string[]; project?: string } };
    typescript?: { projects?: readonly string[]; lintProject?: string | null };
  };
}
export interface InventoryPathDependencies {
  join: (...paths: string[]) => string;
  configDirectory: string;
  configFile: string;
  getRuleControl: (rules: unknown, ruleId: string) => { options: Record<string, unknown> };
}
