import tseslint from "typescript-eslint";

import type { ESLint, Linter } from "eslint";

export interface TypedConfig {
  files?: string[];
  plugins: { "@typescript-eslint": ESLint.Plugin };
  rules?: Linter.RulesRecord;
  languageOptions: {
    parser: typeof tseslint.parser & { meta: { name: string } };
    parserOptions: { project: string; tsconfigRootDir: string; projectService?: boolean; ecmaVersion?: "latest"; sourceType?: "module" };
  };
}

// The typescript-eslint facade omits parser metadata and the provider rule table.
export function typedConfig(project: string, root: string): TypedConfig {
  return {
    languageOptions: {
      parser: tseslint.parser as TypedConfig["languageOptions"]["parser"],
      parserOptions: { project, tsconfigRootDir: root },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
  };
}
