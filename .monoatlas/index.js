import { defineRepoExtension } from "@monoatlas/analyzer/extension";
import globals from "globals";

import { architectureChecks, architectureRegistry } from "./rules/architecture/checks.js";

// The only third-party class bridge preserves ESLint class identity.
// Feature APIs are resolved from packages.yaml by the built-in package policy.
const eslintClasses = {
  files: ["packages/analyzer/src/features/analysis/composition/operations/eslint-plugin.ts"],
  settings: {
    monoatlas: {
      paths: { features: "packages/analyzer/src/features", packages: null },
      publicEntrypoints: ["composition/operations/eslint-plugin.ts"],
    },
  },
};

export default defineRepoExtension({
  name: "repository-custom-rules",
  registry: { architecture: architectureRegistry },
  checks: architectureChecks,
  extendConfig: ({ config }) => [
    ...config,
    eslintClasses,
    {
      files: ["**/*.{js,jsx,mjs,cjs}"],
      rules: { "no-unused-vars": ["error", { args: "after-used", caughtErrors: "all" }] },
    },
    {
      files: ["docs/archive/**/*.mjs"],
      languageOptions: { globals: globals.node },
    },
  ],
});
