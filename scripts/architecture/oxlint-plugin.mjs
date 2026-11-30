import { fileURLToPath } from "node:url";

import { builtinRules } from "eslint/use-at-your-own-risk";

import { packageLayerBoundaryRules } from "../../packages/analyzer/src/infrastructure/eslint/rules/architecture/package-boundaries.js";

const workspaceRoot = fileURLToPath(new URL("../../", import.meta.url));

function workspaceLayerRule(rule) {
  return {
    ...rule,
    create(context) {
      // Resolve package settings from the checkout even when Oxlint is run from a package.
      const settings = { ...context.settings, repoatlas: { root: workspaceRoot, ...context.settings.repoatlas } };
      return rule.create(Object.create(context, { settings: { value: settings } }));
    },
  };
}

export default {
  meta: { name: "repoatlas" },
  rules: {
    ...Object.fromEntries(Object.entries(packageLayerBoundaryRules)
      .map(([id, rule]) => [id, workspaceLayerRule(rule)])),
    "no-dupe-args": builtinRules.get("no-dupe-args"),
    "no-octal": builtinRules.get("no-octal"),
  },
};
