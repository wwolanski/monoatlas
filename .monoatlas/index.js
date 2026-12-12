import { defineRepoExtension } from "@monoatlas/analyzer/extension";
import globals from "globals";

import { architectureChecks, architectureRegistry } from "./rules/architecture/checks.js";

// Both React applications keep their own import alias during the migration.
function localImportOrder(entry) {
  const order = entry.rules?.["import-x/order"];
  if (!Array.isArray(order)) return entry;
  const [severity, options] = order;
  const pathGroups = options.pathGroups.flatMap((item) => item.pattern.startsWith("@explorer/")
    ? [item, { ...item, pattern: item.pattern.replace("@explorer/", "@web/") }] : [item]);
  return { ...entry, rules: { ...entry.rules, "import-x/order": [severity, { ...options, pathGroups }] } };
}

export default defineRepoExtension({
  name: "repository-custom-rules",
  registry: { architecture: architectureRegistry },
  checks: architectureChecks,
  extendConfig: ({ config }) => [
    ...config.map(localImportOrder),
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
