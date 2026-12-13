import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import query from "@tanstack/eslint-plugin-query";
import vitestEslintPlugin from "@vitest/eslint-plugin";
import { Linter } from "eslint";
import boundaries from "eslint-plugin-boundaries";
import { importX } from "eslint-plugin-import-x";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

import { granularSelectorsPlugin as granularSelectors } from "#src/features/analysis/infrastructure/eslint/zustand-eslint-config.js";

const require = createRequire(import.meta.url);
const monoatlasRuleNamespaces = new Set([
  "local",
  "monoatlas-xstate",
  "monoatlas-react-hooks",
  "monoatlas-boundaries",
  "relative-import-extension",
  "internal-import-alias",
]);

interface ProviderPlugin {
  rules?: Record<string, { meta?: { docs?: { description?: string; url?: string }; type?: string; fixable?: string; hasSuggestions?: boolean } }>;
  default?: ProviderPlugin;
  plugin?: ProviderPlugin;
}
const providers: Record<string, { id: string; plugin: object }> = Object.freeze({
  "@typescript-eslint": { id: "typescript-eslint", plugin: tseslint.plugin },
  "@tanstack/query": { id: "@tanstack/eslint-plugin-query", plugin: query },
  boundaries: { id: "eslint-plugin-boundaries", plugin: boundaries },
  import: { id: "eslint-plugin-import-x", plugin: importX },
  "import-x": { id: "eslint-plugin-import-x", plugin: importX },
  "react-hooks": { id: "eslint-plugin-react-hooks", plugin: reactHooks },
  react: { id: "eslint-plugin-react", plugin: react },
  "react-refresh": { id: "eslint-plugin-react-refresh", plugin: reactRefresh },
  "granular-selectors": { id: "eslint-plugin-granular-selectors", plugin: granularSelectors },
  vitest: { id: "@vitest/eslint-plugin", plugin: vitestEslintPlugin },
});

export function splitRuleId(ruleId: unknown): { id: string; namespace: string | null; name: string } {
  if (typeof ruleId !== "string" || ruleId.trim() === "") {
    throw new TypeError("A non-empty ESLint provider rule ID is required.");
  }
  const id = ruleId.trim();
  if (!id.includes("/")) return { id, namespace: null, name: id };
  const parts = id.split("/");
  const scopedNamespace = parts[0].startsWith("@") && parts.length > 2;
  const namespace = scopedNamespace ? `${parts[0]}/${parts[1]}` : parts[0];
  const name = parts.slice(scopedNamespace ? 2 : 1).join("/");
  if (!name) throw new TypeError(`Invalid ESLint provider rule ID "${id}".`);
  return { id, namespace, name };
}

export function packageVersion(packageName: string): string {
  let current = path.dirname(require.resolve(packageName));
  while (true) {
    const manifest = path.join(current, "package.json");
    if (fs.existsSync(manifest)) {
      const metadata: unknown = JSON.parse(fs.readFileSync(manifest, "utf8"));
      if (metadata && typeof metadata === "object" && "name" in metadata && "version" in metadata && metadata.name === packageName && typeof metadata.version === "string") return metadata.version;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error(`Could not find package version for ESLint provider "${packageName}".`);
}

function pluginRule(plugin: ProviderPlugin, name: string) {
  const candidates = [plugin, plugin?.default, plugin?.plugin];
  const entry = candidates.find((candidate) => candidate?.rules?.[name]);
  return entry?.rules?.[name] ?? null;
}

export function resolveProviderRule(ruleId: unknown): { provider: { id: string } | null; rule: ReturnType<typeof pluginRule> } {
  const parsed = splitRuleId(ruleId);
  if (parsed.namespace === null) {
    return { provider: { id: "eslint" }, rule: new Linter({ configType: "eslintrc" }).getRules().get(parsed.name) ?? null };
  }
  const provider = providers[parsed.namespace] ?? null;
  return { provider, rule: provider ? pluginRule(provider.plugin, parsed.name) : null };
}

/** Return whether an installed provider exposes rule metadata for this ID. */
export function isInstalledEslintRule(ruleId: unknown): boolean {
  try {
    const { provider, rule } = resolveProviderRule(ruleId);
    return Boolean(provider && rule);
  } catch {
    return false;
  }
}

/** Best-effort provider identity for an ESLint diagnostic; unknown rules still normalize. */
export function eslintProviderIdentity(ruleId: unknown): { id: string; } {
  if (typeof ruleId !== "string" || ruleId.trim() === "") return { id: "eslint" };
  const parsed = splitRuleId(ruleId);
  if (!parsed.namespace) return { id: "eslint" };
  const provider = providers[parsed.namespace];
  return { id: provider?.id ?? parsed.namespace };
}

export function isMonoAtlasEslintRule(ruleId: unknown): boolean {
  if (typeof ruleId !== "string") return false;
  const slash = ruleId.lastIndexOf("/");
  return slash > 0 && monoatlasRuleNamespaces.has(ruleId.slice(0, slash));
}
