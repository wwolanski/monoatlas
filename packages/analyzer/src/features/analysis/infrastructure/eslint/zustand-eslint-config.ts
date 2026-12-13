import { createRequire } from "node:module";

import type { ESLint } from "eslint";

const require = createRequire(import.meta.url);
const granularSelectors = require("eslint-plugin-granular-selectors") as ESLint.Plugin;

export const granularSelectorsPlugin = granularSelectors;

/** Scope the local, provenance-aware Zustand rule wrapper to resolved integration roots. */
export function createZustandEslintConfigs({ files = [] }: { files?: string[] } = {}): { name: string; files: string[]; plugins: { "granular-selectors": ESLint.Plugin; }; rules: { "granular-selectors/granular-selectors": string; }; }[] {
  if (files.length === 0) return [];
  return [{
    name: "monoatlas/zustand/subscriptions",
    files,
    plugins: { "granular-selectors": granularSelectors },
    // The upstream rule is invoked only through the local provenance wrapper.
    // Enabling it directly would match arbitrary function names and apply unsafe autofixes.
    rules: { "granular-selectors/granular-selectors": "off" },
  }];
}
