import { resolveModuleSpecifier } from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";

/** Follow both MonoAtlas's canonical paths and the configured ESLint resolvers. */
export function resolveEslintModule(context, specifier, settings = context.settings?.monoatlas ?? {}) {
  const filename = context.physicalFilename ?? context.filename;
  const resolution = resolveModuleSpecifier({
    importerPath: filename,
    specifier,
    settings,
    cwd: context.cwd ?? process.cwd(),
  });
  if (resolution?.target) return resolution.target;
  const configured = context.settings?.["import-x/resolver-next"];
  const resolvers = Array.isArray(configured) ? configured : [configured];
  for (const resolver of resolvers) {
    if (typeof resolver?.resolve !== "function") continue;
    const result = resolver.resolve(specifier, filename);
    if (result?.found && typeof result.path === "string") return result.path;
  }
  return null;
}
