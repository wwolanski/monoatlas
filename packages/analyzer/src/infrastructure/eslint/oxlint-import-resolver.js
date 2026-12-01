import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";

const repoAtlasResolvers = new WeakMap();

/** Create the standard TypeScript resolver and retain its portable inputs. */
export function createRepoAtlasImportResolver(options) {
  const resolver = createTypeScriptImportResolver(options);
  repoAtlasResolvers.set(resolver, structuredClone(options));
  return resolver;
}

/**
 * Read the effective import-x resolver setting after ESLint config extensions
 * have been applied. Only the standard RepoAtlas TypeScript resolver has a
 * faithful JSON representation for the Oxlint bridge.
 */
export function serializeOxlintImportResolver(settings = {}) {
  settings ??= {};
  const resolvers = settings["import-x/resolver-next"];
  if (resolvers !== undefined && resolvers !== null) {
    const list = Array.isArray(resolvers) ? resolvers : [resolvers];
    if (list.length !== 1 || !repoAtlasResolvers.has(list[0])) {
      return {
        supported: false,
        reason: "The effective import-x resolver is custom or has unsupported composition.",
      };
    }
    return { supported: true, options: structuredClone(repoAtlasResolvers.get(list[0])) };
  }

  if (["import-x/resolver-legacy", "import-x/resolver", "import-x/resolve"]
    .some((key) => settings[key] !== undefined && settings[key] !== null)) {
    return {
      supported: false,
      reason: "The effective import-x resolver uses custom legacy settings.",
    };
  }

  // With no resolver config import-x uses its standard node resolver.
  return { supported: true, options: null };
}
