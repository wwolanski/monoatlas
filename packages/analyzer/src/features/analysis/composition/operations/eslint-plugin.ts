const recommendedRules = [
  "no-internal-reexports", "no-internal-namespace-imports", "no-internal-import-aliases",
  "no-indirect-reexports", "no-pass-through-public-api", "no-public-api-export-alias",
  "no-public-api-wildcard-export", "no-types-types-file", "relative-import-extension",
  "type-file-requires-export", "type-files-only",
] as const;

/** Build the supported ESLint integration from its named rule implementations. */
export function createMonoAtlasEslintPlugin<Rules extends Record<string, object>>(rules: Rules): {
  meta: { name: string; version: string }; configs: object; rules: Rules; processors: object;
} {
  const plugin = { meta: { name: "monoatlas", version: "0.0.0-local" }, configs: {}, rules, processors: {} };
  Object.assign(plugin.configs, {
    "flat/recommended": [{
      plugins: { monoatlas: plugin },
      rules: Object.fromEntries(recommendedRules.map((name) => [`monoatlas/${name}`, "error"])),
    }],
  });
  return plugin;
}

export { ESLint, Linter, RuleTester } from "eslint";
