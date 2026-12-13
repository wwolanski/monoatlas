import type { Settings } from "#src/features/repository/application/ports/in/types/module-resolution-settings-port.js";
import type { resolveModuleSpecifier } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";

interface ResolverHost { physicalFilename?: string; filename: string; cwd?: string; settings?: Readonly<Record<string, unknown>> }

interface ModuleResolver {
  resolve(specifier: string, filename: string): { found?: boolean; path?: string } | null;
}

function isResolver(value: unknown): value is ModuleResolver {
  return typeof value === "object" && value !== null && "resolve" in value && typeof value.resolve === "function";
}

/** Follow both MonoAtlas's canonical paths and the configured ESLint resolvers. */
export function resolveEslintModuleWith(useResolveModuleSpecifier: typeof resolveModuleSpecifier, context: ResolverHost, specifier: string, settings: Settings = (context.settings?.monoatlas ?? {})): string | null {
  const filename = context.physicalFilename ?? context.filename;
  const resolution = useResolveModuleSpecifier({
    importerPath: filename,
    specifier,
    settings,
    cwd: context.cwd ?? process.cwd(),
  });
  if (resolution?.target) return resolution.target;
  const configured = context.settings?.["import-x/resolver-next"];
  const resolvers: readonly unknown[] = Array.isArray(configured) ? configured : [configured];
  for (const resolver of resolvers) {
    if (!isResolver(resolver)) continue;
    const result = resolver.resolve(specifier, filename);
    if (result?.found && typeof result.path === "string") return result.path;
  }
  return null;
}
