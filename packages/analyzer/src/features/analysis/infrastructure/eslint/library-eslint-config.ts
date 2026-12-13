import queryEslintPlugin from "@tanstack/eslint-plugin-query";

import { createQueryEslintConfigs } from "#src/features/analysis/infrastructure/eslint/query-eslint-config.js";
import { createXstateEslintConfigs, xstatePlugin } from "#src/features/analysis/infrastructure/eslint/xstate-eslint-config.js";
import { createZustandEslintConfigs, granularSelectorsPlugin } from "#src/features/analysis/infrastructure/eslint/zustand-eslint-config.js";
import type { ResolvedLibraryIntegration } from "#src/features/architecture/index.js";

// Executable adapters are explicit imports. The shared JSON catalog contains data only.
type IntegrationNode = { role?: string; path: string; kind: string; nodeId: string };
interface IntegrationState {
  integration: Omit<ResolvedLibraryIntegration, "owner">;
  activeFeatures: readonly string[];
  repositoryActive: boolean;
  features: Record<string, { nodes: readonly IntegrationNode[] }>;
  repositoryNodes: readonly IntegrationNode[];
}

type Adapter = typeof createQueryEslintConfigs | typeof createXstateEslintConfigs | typeof createZustandEslintConfigs;
type LibraryConfig = ReturnType<Adapter>[number] & { ignores: string[] };
const adapters: Record<string, Adapter> = { "tanstack-query": createQueryEslintConfigs, zustand: createZustandEslintConfigs, xstate: createXstateEslintConfigs };
export const libraryEslintPlugins: Record<string, object> = { "@tanstack/query": queryEslintPlugin, "granular-selectors": granularSelectorsPlugin, "monoatlas-xstate": xstatePlugin };

export function createLibraryEslintConfigs(integrations: readonly IntegrationState[], { manifest = [], ignores = [], ruleControls = {}, root = process.cwd() }: { manifest?: string[]; ignores?: string[]; ruleControls?: object; root?: string } = {}): LibraryConfig[] {
  return integrations.flatMap((state) => {
    if (!state.integration.eslintAdapter || (!state.repositoryActive && !state.activeFeatures.length)) return [];
    const adapter = adapters[state.integration.eslintAdapter];
    if (!adapter) throw new TypeError(`No shipped ESLint adapter for "${state.integration.id}".`);
    const repositoryIds = new Set(state.integration.packages.flatMap((entry) => entry.repositoryNodes));
    const roots = [
      ...state.activeFeatures.map((name) => state.features[name].nodes.find((node) => node.role === "feature")),
      ...state.repositoryNodes.filter((node) => repositoryIds.has(node.nodeId)),
    ].filter((node) => node !== undefined);
    const files = [...new Set(roots.map((node) => node.kind === "file" ? node.path : `${node.path}/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}`))];
    return adapter({ files, typedFiles: files.flatMap((file) => manifest.map((pattern) => [file, pattern])), ruleControls, root })
      .map((config) => ({ ...config, ignores }));
  });
}
