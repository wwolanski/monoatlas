import react from "eslint-plugin-react";
import reactRefresh from "eslint-plugin-react-refresh";

import { createReactProviderAdapter, reactProviderRecommendedRules } from "#src/features/analysis/infrastructure/eslint/react-provider-adapter.js";

import type { Linter } from "eslint";

/** Shared React rule setup for repository clients and opted-in UI packages. */
export function createReactEslintConfig({ files, ruleControls = {}, root = process.cwd(), jsx = true }: {
  files: string[];
  ruleControls?: object;
  root?: string;
  jsx?: boolean;
}): Linter.Config {
  const adapter = createReactProviderAdapter({ ruleControls, root });
  return {
    name: "monoatlas/react/recommended",
    files,
    ...(jsx ? { languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } } : {}),
    settings: { react: { version: "detect" } },
    plugins: { react, "monoatlas-react-hooks": adapter, "react-refresh": reactRefresh },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs["jsx-runtime"].rules,
      ...Object.fromEntries(Object.entries(reactProviderRecommendedRules)
        .map(([name, severity]) => [`monoatlas-react-hooks/${name.slice("react-hooks/".length)}`, severity])),
      "monoatlas-react-hooks/exhaustive-deps": "error",
      "react/jsx-no-target-blank": "off",
      "react-refresh/only-export-components": ["error", { allowConstantExport: true }],
    },
  };
}
