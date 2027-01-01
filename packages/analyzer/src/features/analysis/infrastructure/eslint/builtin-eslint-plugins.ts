import vitestEslintPlugin from "@vitest/eslint-plugin";
import boundaries from "eslint-plugin-boundaries";
import tseslint from "typescript-eslint";

import { libraryEslintPlugins } from "#src/features/analysis/infrastructure/eslint/library-eslint-config.js";
import { localArchitectureRules } from "#src/features/analysis/infrastructure/eslint/local-architecture-plugin.js";
import { createReactProviderAdapter } from "#src/features/analysis/infrastructure/eslint/react-provider-adapter.js";
import noRelativeInternalImportsRule from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/no-relative-internal-imports.js";
import relativeImportExtensionRule from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/relative-import-extension.js";

export function builtinEslintPlugins(): Record<string, object> {
  return {
    ...libraryEslintPlugins,
    local: localArchitectureRules,
    "monoatlas-react-hooks": createReactProviderAdapter({ ruleControls: {}, root: process.cwd() }),
    vitest: vitestEslintPlugin,
    boundaries,
    "@typescript-eslint": tseslint.plugin,
    "relative-import-extension": { rules: { "require-extension": relativeImportExtensionRule } },
    "internal-import-alias": { rules: { "no-relative-imports": noRelativeInternalImportsRule } },
  };
}
