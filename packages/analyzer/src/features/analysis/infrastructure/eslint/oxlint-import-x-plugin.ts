import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import importX from "eslint-plugin-import-x";

type RuleLike = Record<string, unknown>;
type PluginLike = Record<string, unknown> & { rules: Record<string, unknown> };
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Share the import settings and reconstructed resolver for one lint scope.
 * Import-x includes settings in its resolution-cache keys, so keep MonoAtlas
 * architecture settings in the contexts of the rules that use them.
 */
export function createOxlintImportXPlugin(settings: Record<string, unknown>): PluginLike {
  const importSettings = Object.fromEntries(Object.entries(settings)
    .filter(([key]) => key.startsWith("import-x/") || key.startsWith("import/")));
  const monoatlas = settings.monoatlas;
  const options = isRecord(monoatlas) ? monoatlas.oxlintImportResolver : undefined;
  if (options && typeof options === "object" && !Array.isArray(options)) {
    importSettings["import-x/resolver-next"] = [createTypeScriptImportResolver(options)];
  }

  const withImportSettings = (rule: unknown): RuleLike => {
    if (!isRecord(rule)) return {};
    const create = rule.create;
    if (typeof create !== "function") return rule;
    return {
    ...rule,
    create(context: unknown): unknown {
      const compatibleContext = Object.create(context && typeof context === "object" ? context : null, {
        settings: { configurable: true, enumerable: true, value: importSettings },
      }) as Record<string, unknown>;
      const visitors: unknown = Reflect.apply(create, rule, [compatibleContext]);
      return visitors;
    },
  };
  };
  const plugin: unknown = importX;
  if (!isRecord(plugin) || !isRecord(plugin.rules)) throw new Error("eslint-plugin-import-x exposed an invalid plugin registry.");
  const pluginRules = plugin.rules;
  return {
    ...plugin,
    rules: {
      ...pluginRules,
      "no-unresolved": withImportSettings(pluginRules["no-unresolved"]),
      order: withImportSettings(pluginRules.order),
    },
  };
}
