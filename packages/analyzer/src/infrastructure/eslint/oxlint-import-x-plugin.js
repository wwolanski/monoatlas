import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import importX from "eslint-plugin-import-x";

/**
 * Build the import-x plugin used by Oxlint's JavaScript bridge. The flat ESLint
 * config stores a live resolver instance, which cannot cross the bridge's JSON
 * sidecar. Rebuild that instance from the equivalent plain settings instead.
 */
export function createOxlintImportXPlugin() {
  // The bridge shares the settings object across files in this scope.
  const resolvers = new Map();
  const resolverFor = (options) => {
    let resolver = resolvers.get(options);
    if (!resolver) {
      resolver = createTypeScriptImportResolver(options);
      resolvers.set(options, resolver);
    }
    return resolver;
  };
  const withResolverSettings = (rule) => ({
    ...rule,
    create(context) {
      const options = context.settings?.repoatlas?.oxlintImportResolver;
      if (!options) return rule.create(context);
      const settings = {
        ...context.settings,
        "import-x/resolver-next": [resolverFor(options)],
      };
      const compatibleContext = Object.create(context, {
        settings: { configurable: true, enumerable: true, value: settings },
      });
      return rule.create(compatibleContext);
    },
  });
  return {
    ...importX,
    rules: {
      ...importX.rules,
      "no-unresolved": withResolverSettings(importX.rules["no-unresolved"]),
      order: withResolverSettings(importX.rules.order),
    },
  };
}
