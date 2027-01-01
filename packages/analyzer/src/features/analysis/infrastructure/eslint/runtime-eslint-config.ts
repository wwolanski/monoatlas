import js from "@eslint/js";
import globals from "globals";

import type { ownerContext } from "#src/features/analysis/infrastructure/eslint/create-config.js";
import { createReactEslintConfig } from "#src/features/analysis/infrastructure/eslint/react-eslint-config.js";
import { normalizeRuleControls } from "#src/features/rules/controls.js";

import type { Linter } from "eslint";

const coreJavaScriptRules: NonNullable<Linter.Config["rules"]> = {
  ...js.configs.recommended.rules,
  "no-unused-vars": [
    "error",
    {
      argsIgnorePattern: "^_",
      varsIgnorePattern: "^_",
      caughtErrorsIgnorePattern: "^_",
    },
  ],
};

export function createRuntimeEslintConfigs({ sourceLint, clientRuntimePatterns, packageFiles, nodeToolingPatterns,
  effectiveConfig, repositoryRoot, packageRuntime, source, features }: {
  sourceLint: boolean; clientRuntimePatterns: string[]; packageFiles: string | null; nodeToolingPatterns: string[];
  effectiveConfig: ReturnType<typeof ownerContext>; repositoryRoot: string;
  packageRuntime: { files: string[]; capabilities: readonly string[] }[] | null; source: string; features: string | null;
}): Linter.Config[] {
  const compact = (values: (string | null)[]) => values.filter((value): value is string => Boolean(value));
  const nestedGlob = (root: string | null, suffix: string) => !root ? null : root === "." ? suffix : `${root}/${suffix}`;
  return [
  {
    files: ["**/*.{js,jsx,mjs}"],
    languageOptions: {
      ecmaVersion: "latest",
      parserOptions: {
        ecmaVersion: "latest",
        ecmaFeatures: { jsx: true },
        sourceType: "module",
      },
    },
    rules: {
      ...(sourceLint ? coreJavaScriptRules : {}),
    },
  },
  ...(clientRuntimePatterns.length ? [{
    files: clientRuntimePatterns,
    ignores: compact([packageFiles, "**/*.{cjs,cts}", ...nodeToolingPatterns]),
    languageOptions: { globals: { ...globals.browser } },
  }] : []),
  {
    files: ["**/*.cjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: { ...globals.node },
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "commonjs",
      },
    },
    rules: {
      ...(sourceLint ? coreJavaScriptRules : {}),
    },
  },
  ...(clientRuntimePatterns.length ? [{
    ...createReactEslintConfig({
      files: clientRuntimePatterns,
      ruleControls: normalizeRuleControls(effectiveConfig.rules ?? {}),
      root: repositoryRoot,
      jsx: false,
    }),
    ignores: compact([packageFiles, ...nodeToolingPatterns]),
  }, {
    files: clientRuntimePatterns,
    ignores: compact([packageFiles, ...nodeToolingPatterns, "**/*.{cjs,cts}"]),
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
  }] : []),
  ...(packageRuntime ?? (packageFiles ? [{ files: [packageFiles], capabilities: ["node"] }] : [])).map(({ files, capabilities }) => ({
    files,
    languageOptions: { globals: {
      ...(capabilities.includes("browser") ? globals.browser : {}),
      ...(capabilities.some((capability) => capability === "node" || capability === "tooling") ? globals.node : {}),
    } },
  })),
  {
    files: ["**/*.{cts,mts,ts,tsx}"],
    rules: {
      // TypeScript declares component props in the type system, so the React
      // runtime prop-types rule must not require a duplicate declaration.
      "react/prop-types": "off",
    },
  },
  {
    files: compact([
      nestedGlob(source, "components/**/*.{js,jsx}"),
      nestedGlob(source, "app/providers/**/*.{js,jsx}"),
      nestedGlob(features, "*/components/**/*.{js,jsx}"),
    ]),
    rules: {
      "react/prop-types": "off",
    },
  },
  {
    files: nodeToolingPatterns,
    languageOptions: {
      globals: globals.node,
    },
  },
  ];
}
