import queryEslintPlugin from "@tanstack/eslint-plugin-query";

import { createQueryEslintConfigs } from "#src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js";
import { createXstateEslintConfigs, xstatePlugin } from "#src/features/analysis/infrastructure/adapters/out/eslint/xstate-eslint-config.js";
import { createZustandEslintConfigs, granularSelectorsPlugin } from "#src/features/analysis/infrastructure/adapters/out/eslint/zustand-eslint-config.js";

// Executable adapters are explicit imports. The shared JSON catalog contains data only.
const adapters = { "tanstack-query": createQueryEslintConfigs, zustand: createZustandEslintConfigs, xstate: createXstateEslintConfigs };
/** @type {Record<string, import("eslint").ESLint.Plugin>} */
export const libraryEslintPlugins = { "@tanstack/query": queryEslintPlugin, "granular-selectors": granularSelectorsPlugin, "monoatlas-xstate": xstatePlugin };

export function createLibraryEslintConfigs(integrations, { manifest = [], ignores = [], ruleControls = {}, root = process.cwd() } = {}) {
  return integrations.flatMap((state) => {
    if (!state.integration.eslintAdapter || (!state.repositoryActive && !state.activeFeatures.length)) return [];
    const adapter = adapters[state.integration.eslintAdapter];
    if (!adapter) throw new TypeError(`No shipped ESLint adapter for "${state.integration.id}".`);
    const repositoryIds = new Set(state.integration.packages.flatMap((entry) => entry.repositoryNodes));
    const roots = [
      ...state.activeFeatures.map((name) => state.features[name].nodes.find((node) => node.role === "feature")),
      ...state.repositoryNodes.filter((node) => repositoryIds.has(node.nodeId)),
    ].filter(Boolean);
    const files = [...new Set(roots.map((node) => node.kind === "file" ? node.path : `${node.path}/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}`))];
    return adapter({ files, typedFiles: files.flatMap((file) => manifest.map((pattern) => [file, pattern])), ruleControls, root })
      .map((config) => ({ ...config, ignores }));
  });
}
