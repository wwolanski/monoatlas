import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import importX from "eslint-plugin-import-x";

/**
 * Share the import settings and reconstructed resolver for one lint scope.
 * Import-x includes settings in its resolution-cache keys, so keep RepoAtlas
 * architecture settings in the contexts of the rules that use them.
 */
export function createOxlintImportXPlugin(settings) {
  const importSettings = Object.fromEntries(Object.entries(settings)
    .filter(([key]) => key.startsWith("import-x/") || key.startsWith("import/")));
  const options = settings.repoatlas?.oxlintImportResolver;
  if (options) importSettings["import-x/resolver-next"] = [createTypeScriptImportResolver(options)];

  const withImportSettings = (rule) => ({
    ...rule,
    create(context) {
      const compatibleContext = Object.create(context, {
        settings: { configurable: true, enumerable: true, value: importSettings },
      });
      return rule.create(compatibleContext);
    },
  });
  return {
    ...importX,
    rules: {
      ...importX.rules,
      "no-unresolved": withImportSettings(importX.rules["no-unresolved"]),
      order: withImportSettings(importX.rules.order),
    },
  };
}
