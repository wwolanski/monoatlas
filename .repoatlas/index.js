import { defineRepoExtension } from "@repoatlas/analyzer/extension";
import globals from "globals";

import { architectureChecks, architectureRegistry } from "./rules/architecture/checks.js";

export default defineRepoExtension({
  name: "repository-custom-rules",
  registry: { architecture: architectureRegistry },
  checks: architectureChecks,
  extendConfig: ({ config }) => [
    ...config,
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
