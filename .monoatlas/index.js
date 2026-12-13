import path from "node:path";

import { defineRepoExtension } from "@monoatlas/analyzer/extension";
import globals from "globals";

import { architectureChecks, architectureRegistry } from "./rules/architecture/checks.js";
import { featureEntries } from "./rules/architecture/feature-entries.js";

// API-005 recognizes feature entrypoints relative to a feature root. Limit
// those settings to the exact files checked by SELF, including the adapter
// that preserves the ESLint class identities. No package export is added.
const features = "packages/analyzer/src/features";
const contracts = [...Object.keys(featureEntries), "analysis/infrastructure/adapters/out/eslint/classes"];
const analyzerEntries = {
  files: contracts.map((entry) => `${features}/${entry}.ts`),
  settings: {
    monoatlas: {
      paths: { features },
      publicEntrypoints: [...new Set(contracts.map((entry) => entry.slice(entry.indexOf("/") + 1) + ".ts"))],
    },
  },
};

// Package JS batches have no parser project. Resolve their Vitest imports
// against the same source aliases as the corresponding typed tests.
function testImportSettings({ packages, repositoryRoot, config }) {
  if (config.typescript.lintProject || !["packages/analyzer", "packages/cli"].includes(packages)) return [];
  return [{
    files: [`${packages}/tests/**/*.{js,mjs}`],
    settings: {
      "import-x/resolver-legacy": {
        typescript: {
          project: path.resolve(repositoryRoot, packages, "tsconfig.json"),
          extensionAlias: { ".js": [".ts", ".js"], ".mjs": [".mts", ".mjs"] },
        },
      },
    },
  }];
}

export default defineRepoExtension({
  name: "repository-custom-rules",
  registry: { architecture: architectureRegistry },
  checks: architectureChecks,
  extendConfig: ({ config, context }) => [
    ...config,
    analyzerEntries,
    ...testImportSettings(context),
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
