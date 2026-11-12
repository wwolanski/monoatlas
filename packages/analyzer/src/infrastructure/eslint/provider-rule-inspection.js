import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

import { Linter } from "eslint";
import boundaries from "eslint-plugin-boundaries";
import { importX } from "eslint-plugin-import-x";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import query from "@tanstack/eslint-plugin-query";
import granularSelectors from "eslint-plugin-granular-selectors";
import { vitestEslintPlugin } from "#src/infrastructure/eslint/vitest-eslint-config.js";
import { collectRuleDefinitions } from "#src/domain/rules/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/index.js";

const INSPECTION_API_VERSION = "repoatlas.provider-rule-inspection/v1";
const require = createRequire(import.meta.url);
const repoatlasRuleNamespaces = new Set([
  "local",
  "repoatlas-xstate",
  "repoatlas-react-hooks",
  "repoatlas-boundaries",
  "relative-import-extension",
  "internal-import-alias",
]);

const providers = Object.freeze({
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

function splitRuleId(ruleId) {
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

function packageVersion(packageName) {
  let current = path.dirname(require.resolve(packageName));
  while (true) {
    const manifest = path.join(current, "package.json");
    if (fs.existsSync(manifest)) {
      const metadata = JSON.parse(fs.readFileSync(manifest, "utf8"));
      if (metadata.name === packageName && typeof metadata.version === "string") return metadata.version;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error(`Could not find package version for ESLint provider "${packageName}".`);
}

function pluginRule(plugin, name) {
  const candidates = [plugin, plugin?.default, plugin?.plugin];
  const entry = candidates.find((candidate) => candidate?.rules?.[name]);
  return entry?.rules?.[name] ?? null;
}

function resolveProviderRule(ruleId) {
  const parsed = splitRuleId(ruleId);
  if (parsed.namespace === null) {
    return { provider: { id: "eslint" }, rule: new Linter({ configType: "eslintrc" }).getRules().get(parsed.name) ?? null };
  }
  const provider = providers[parsed.namespace] ?? null;
  return { provider, rule: provider ? pluginRule(provider.plugin, parsed.name) : null };
}

function publicMappings(ruleId, registry) {
  return collectRuleDefinitions(registry)
    .filter(({ definition }) => definition.executors.some((executor) => executor.rule === ruleId))
    .map(({ definition }) => definition.code)
    .sort();
}

/** Inspect an installed upstream ESLint rule without making it a RepoAtlas control. */
export function inspectEslintRule(ruleId, { registry = lintMessageRegistry } = {}) {
  const parsed = splitRuleId(ruleId);
  const { provider, rule } = resolveProviderRule(parsed.id);
  if (!provider) throw new Error(`Unknown ESLint provider namespace "${parsed.namespace}" for rule "${parsed.id}".`);
  if (!rule) throw new Error(`Unknown ESLint provider rule "${parsed.id}".`);

  const providerVersion = packageVersion(provider.id);
  return {
    apiVersion: INSPECTION_API_VERSION,
    rule: {
      id: parsed.id,
      executorRuleId: parsed.id,
      description: rule.meta?.docs?.description ?? null,
      docsUrl: rule.meta?.docs?.url ?? null,
      type: rule.meta?.type ?? null,
      fixable: rule.meta?.fixable ?? null,
      hasSuggestions: rule.meta?.hasSuggestions === true,
    },
    provider: { id: provider.id, version: providerVersion },
    publicRuleIds: publicMappings(parsed.id, registry),
    configuration: { controlsSupported: false },
  };
}

/** Return whether an installed provider exposes rule metadata for this ID. */
export function isInstalledEslintRule(ruleId) {
  try {
    const { provider, rule } = resolveProviderRule(ruleId);
    return Boolean(provider && rule);
  } catch {
    return false;
  }
}

/** Best-effort provider identity for an ESLint diagnostic; unknown rules still normalize. */
export function eslintProviderIdentity(ruleId) {
  if (typeof ruleId !== "string" || ruleId.trim() === "") return { id: "eslint" };
  const parsed = splitRuleId(ruleId);
  if (!parsed.namespace) return { id: "eslint" };
  const provider = providers[parsed.namespace];
  return { id: provider?.id ?? parsed.namespace };
}

export function isRepoAtlasEslintRule(ruleId) {
  if (typeof ruleId !== "string") return false;
  const slash = ruleId.lastIndexOf("/");
  return slash > 0 && repoatlasRuleNamespaces.has(ruleId.slice(0, slash));
}
