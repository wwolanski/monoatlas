import { xstateRules } from "#src/infrastructure/eslint/rules/xstate/index.js";

export const xstatePlugin = { meta: { name: "repoatlas-xstate", version: "2.0.0" }, rules: xstateRules };

export function createXstateEslintConfigs({ files = [] } = {}) {
  if (files.length === 0) return [];
  return [{
    name: "repoatlas/xstate/usage",
    files,
    plugins: { "repoatlas-xstate": xstatePlugin },
    rules: Object.fromEntries(Object.keys(xstateRules).map((name) => [`repoatlas-xstate/${name}`, "error"])),
  }];
}
