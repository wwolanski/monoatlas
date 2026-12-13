import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";

type ResolverOptions = Parameters<typeof createTypeScriptImportResolver>[0];
type Resolver = ReturnType<typeof createTypeScriptImportResolver>;
type SerializedResolver = { supported: true; options: ResolverOptions | null } |
  { supported: false; reason: string };

const monoAtlasResolvers = new WeakMap<object, ResolverOptions>();

/** Create the standard TypeScript resolver and retain its portable inputs. */
export function createMonoAtlasImportResolver(options: ResolverOptions): Resolver {
  const resolver = createTypeScriptImportResolver(options);
  monoAtlasResolvers.set(resolver, structuredClone(options));
  return resolver;
}

/**
 * Read the effective import-x resolver setting after ESLint config extensions
 * have been applied. Only the standard MonoAtlas TypeScript resolver has a
 * faithful JSON representation for the Oxlint bridge.
 */
export function serializeOxlintImportResolver(settings: Record<string, unknown> = {}): SerializedResolver {
  const resolvers = settings["import-x/resolver-next"];
  if (resolvers !== undefined && resolvers !== null) {
    const list: unknown[] = Array.isArray(resolvers) ? resolvers : [resolvers];
    const resolver = list[0];
    if (list.length !== 1 || !resolver || typeof resolver !== "object" || !monoAtlasResolvers.has(resolver)) {
      return {
        supported: false,
        reason: "The effective import-x resolver is custom or has unsupported composition.",
      };
    }
    const options = monoAtlasResolvers.get(resolver);
    if (!options) return { supported: false, reason: "The effective import-x resolver is custom or has unsupported composition." };
    return { supported: true, options: structuredClone(options) };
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
