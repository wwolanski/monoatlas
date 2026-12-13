import fs from "node:fs";
import path from "node:path";

import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/features/architecture/index.js";
import type { ResolverContext } from "#src/features/repository/infrastructure/observation/resolver-context.js";
import { createResolverContext } from "#src/features/repository/infrastructure/observation/resolver-context.js";
import { typeScriptPathsForFile, typeScriptPathTargets } from "#src/features/repository/infrastructure/observation/typescript-paths.js";
import type { Project } from "#src/features/repository/infrastructure/observation/typescript-project-membership.js";

export interface Settings {
  root?: string;
  repositoryRoot?: string;
  resolverContext?: ResolverContext;
  moduleResolutionProjects?: readonly (string | Project)[] | null;
  publicEntrypoints?: readonly string[];
  paths?: {source?: string; features?: string | null; packages?: string | null};
  alias?: unknown;
}
interface Feature { root: string; name: string; [FEATURE_CONTEXT]?: ResolverContext }
interface ResolutionOptions {
  importerPath?: string;
  specifier?: string;
  settings?: Settings;
  extensionMap?: Readonly<Record<string, string>>;
  dependencyKind?: string;
  kind?: string;
  cwd?: string;
  resolverContext?: ResolverContext;
}
interface Resolution { kind: string; cleanSpecifier: string; target: string | null; unresolved?: string; aliasSource?: string }
type State = ReturnType<typeof resolverState>;
type OptionalSettings = Settings | undefined;
type Namespace = string | undefined;
type ExtensionMap = ResolutionOptions["extensionMap"];

export const DEFAULT_EXTENSION_MAP = Object.freeze({
  ".ts": ".js",
  ".tsx": ".js",
  ".mts": ".mjs",
  ".cts": ".cjs",
  ".js": ".js",
  ".jsx": ".jsx",
  ".mjs": ".mjs",
  ".cjs": ".cjs",
});

export function publicEntrypointsForSettings(settings: OptionalSettings): readonly string[] {
  const configured = settings?.publicEntrypoints;
  if (!Array.isArray(configured) || configured.length === 0) {
    return DEFAULT_PUBLIC_ENTRYPOINTS;
  }
  return configured
    .filter((entrypoint): entrypoint is string => typeof entrypoint === "string" && entrypoint.trim() !== "")
    .map((entrypoint) =>
      path.posix.normalize(entrypoint.replaceAll("\\", "/").replace(/^\.\//, "")),
    );
}

const SOURCE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
];

const RUNTIME_EXTENSION_ALIASES: Record<string, string[]> = {
  ".js": [".js", ".jsx", ".ts", ".tsx"],
  ".jsx": [".jsx", ".tsx"],
  ".mjs": [".mjs", ".mts"],
  ".cjs": [".cjs", ".cts"],
};
const TYPE_EXTENSION_ALIASES = {
  ".js": [".d.ts"],
  ".mjs": [".d.mts"],
  ".cjs": [".d.cts"],
};

const RELATIVE_SPECIFIER = /^\.{1,2}(?:\/|$)/;
const URL_SPECIFIER = /^[A-Za-z][A-Za-z0-9+.-]*:/;

// These caches are intentionally bounded. ESLint normally lives for one
// invocation, but keeping the bound also makes the module safe for editors
// and other long-lived hosts which lint many projects in one process.
const CACHE_LIMITS = Object.freeze({
  stat: 150_000,
  resolve: 100_000,
  sourceRoot: 10_000,
  featuresRoot: 10_000,
  projectRoots: 10_000,
  feature: 100_000,
  entrypointPaths: 25_000,
  featureEntrypoint: 25_000,
});

function createLruCache<T>(limit: number) {
  const entries = new Map<string, T>();

  return {
    get(key: string) {
      if (!entries.has(key)) return undefined;
      const value = entries.get(key)!;
      // Refresh the entry so frequently used imports survive large runs.
      entries.delete(key);
      entries.set(key, value);
      return value;
    },

    set(key: string, value: T) {
      if (entries.has(key)) entries.delete(key);
      entries.set(key, value);
      while (entries.size > limit) {
        entries.delete(entries.keys().next().value!);
      }
    },

    clear() {
      entries.clear();
    },
  };
}

function stableSerialize(value: unknown, seen = new Set<unknown>()): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";

  switch (typeof value) {
    case "string":
      return `string:${JSON.stringify(value)}`;
    case "number":
      return `number:${String(value)}`;
    case "boolean":
      return `boolean:${String(value)}`;
    case "bigint":
      return `bigint:${String(value)}`;
    case "function":
      return `function:${String(value)}`;
    case "symbol":
      return `symbol:${String(value)}`;
    default:
      break;
  }

  if (seen.has(value)) return "circular";
  seen.add(value);

  let serialized;
  if (Array.isArray(value)) {
    serialized = `array:[${value
      .map((item) => stableSerialize(item, seen))
      .join(",")}]`;
  } else {
    serialized = `object:{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${stableSerialize((value as Record<string, unknown>)[key], seen)}`,
      )
      .join(",")}}`;
  }

  seen.delete(value);
  return serialized;
}

function settingsCacheValue(settings: OptionalSettings, state: {projectSettingsKeys: WeakMap<object, number>; nextProjectSettingsKey: number}) {
  const projects = settings?.moduleResolutionProjects;
  if (projects && !state.projectSettingsKeys.has(projects)) {
    state.projectSettingsKeys.set(projects, ++state.nextProjectSettingsKey);
  }
  return {
    root: settings?.root,
    repositoryRoot: settings?.repositoryRoot,
    moduleResolutionProjects: projects ? state.projectSettingsKeys.get(projects) : null,
    source: settings?.paths?.source,
    features: settings?.paths?.features,
    packages: settings?.paths?.packages,
    alias: settings?.alias,
  };
}

function sameSettingsCacheValue(left: Record<string, unknown>, right: Record<string, unknown>) {
  return Object.keys(right).every((key) => left[key] === right[key]);
}

const FEATURE_CONTEXT = Symbol("monoatlas.resolverContext");

function resolverState(resolverContext: ResolverContext) {
  return resolverContext.cache("module-specifier-resolver", () => ({
    settingsKeyCache: new WeakMap<object, Map<string, { key: string; value: Record<string, unknown> }>>(),
    projectSettingsKeys: new WeakMap<object, number>(),
    nextProjectSettingsKey: 0,
    statCache: createLruCache<boolean>(CACHE_LIMITS.stat),
    resolveCache: createLruCache<Resolution | null>(CACHE_LIMITS.resolve),
    sourceRootCache: createLruCache<string>(CACHE_LIMITS.sourceRoot),
    featuresRootCache: createLruCache<string | null>(CACHE_LIMITS.featuresRoot),
    projectRootsCache: createLruCache<string[]>(CACHE_LIMITS.projectRoots),
    featureCache: createLruCache<Feature | null>(CACHE_LIMITS.feature),
    entrypointPathsCache: createLruCache<string[]>(CACHE_LIMITS.entrypointPaths),
    featureEntrypointCache: createLruCache<boolean>(CACHE_LIMITS.featureEntrypoint),
    cacheStats: { statHits: 0, statMisses: 0, resolveHits: 0, resolveMisses: 0 },
    featureCacheNamespaces: new WeakMap<Feature, string>(),
  }));
}

function settingsCacheKey(settings: OptionalSettings, cwd: string, resolverContext: ResolverContext) {
  const state = resolverState(resolverContext);
  if (
    settings !== null &&
    (typeof settings === "object" || typeof settings === "function")
  ) {
    let keysByCwd = state.settingsKeyCache.get(settings);
    if (!keysByCwd) {
      keysByCwd = new Map();
      state.settingsKeyCache.set(settings, keysByCwd);
    }
    const cached = keysByCwd.get(cwd);
    const currentValue = settingsCacheValue(settings, state);
    if (cached && sameSettingsCacheValue(cached.value, currentValue)) {
      return cached.key;
    }

    const key = stableSerialize({ cwd, settings: currentValue });
    keysByCwd.set(cwd, { key, value: currentValue });
    return key;
  }

  return stableSerialize({ cwd, settings: settingsCacheValue(settings, state) });
}

function contextForSettings(settings: OptionalSettings) {
  return settings?.resolverContext ?? createResolverContext();
}

export function isRelativeSpecifier(value: unknown): boolean {
  return typeof value === "string" && RELATIVE_SPECIFIER.test(value);
}

export function stripSpecifierQueryAndHash(value: unknown): string {
  if (typeof value !== "string") return "";
  const suffixStart = value.search(/[?#]/);
  return suffixStart === -1 ? value : value.slice(0, suffixStart);
}

function normalizeAlias(alias: unknown) {
  if (typeof alias !== "string") return "";
  return alias.trim().replace(/\/+$/, "");
}

export function isConfiguredAliasSpecifier(value: unknown, alias?: unknown): boolean {
  const normalizedAlias = normalizeAlias(alias);
  if (!normalizedAlias || typeof value !== "string") return false;
  return (
    value === normalizedAlias || value.startsWith(`${normalizedAlias}/`)
  );
}

function isSchemeSpecifier(value: string) {
  return (
    value.startsWith("//") ||
    value.startsWith("/") ||
    URL_SPECIFIER.test(value)
  );
}

function specifierKind(value: string, alias: unknown) {
  if (isRelativeSpecifier(value)) return "relative";
  if (isSchemeSpecifier(value)) return null;
  if (isConfiguredAliasSpecifier(value, alias)) return "alias";
  return null;
}

function absolutePath(filename: string | undefined, cwd = process.cwd()) {
  if (
    typeof filename !== "string" ||
    filename === "" ||
    filename === "<input>" ||
    filename === "<text>"
  ) {
    return null;
  }
  return path.normalize(path.isAbsolute(filename) ? filename : path.resolve(cwd, filename));
}

function repositoryRoot(settings: Settings | undefined, cwd = process.cwd()) {
  const configuredRoot = settings?.root;
  return path.resolve(
    cwd,
    typeof configuredRoot === "string" && configuredRoot !== ""
      ? configuredRoot
      : ".",
  );
}

function packageImportsTarget(importerPath: string | undefined, specifier: string, cwd = process.cwd()) {
  const importer = absolutePath(importerPath, cwd);
  if (!importer || typeof specifier !== "string" || !specifier.startsWith("#")) return null;
  let directory = path.dirname(importer);
  while (true) {
    const manifestPath = path.join(directory, "package.json");
    if (fs.existsSync(manifestPath)) {
      let manifest;
      try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { name?: string; imports?: Record<string, unknown> }; } catch { return null; }
      const imports = manifest.imports;
      if (!imports || typeof imports !== "object" || Array.isArray(imports)) return null;
      // Self-check observes the local sources. The package manifest describes
      // installed artifacts and intentionally omits the Vitest-only test alias.
      const owner = path.basename(directory);
      const selfHosted = ["analyzer", "cli"].includes(owner) && manifest.name === "@monoatlas/" + owner &&
        directory === path.resolve(cwd, "packages", owner);
      if (selfHosted && owner === "analyzer" && specifier.startsWith("#tests/") && isInside(path.join(directory, "tests"), importer)) {
        const tests = path.join(directory, "tests");
        const helper = path.resolve(tests, specifier.slice("#tests/".length));
        return isInside(tests, helper) ? helper : null;
      }
      const keys = Object.keys(imports);
      const exact = Object.hasOwn(imports, specifier) ? specifier : null;
      const pattern = exact ? null : keys
        .filter((key) => key.includes("*") && key.indexOf("*") === key.lastIndexOf("*"))
        .map((key) => {
          const [before, after] = key.split("*");
          return specifier.startsWith(before) && specifier.endsWith(after) && specifier.length >= before.length + after.length
            ? { key, before, after, capture: specifier.slice(before.length, specifier.length - after.length) }
            : null;
        })
        .filter((entry) => entry !== null)
        .sort((left, right) => right.before.length - left.before.length || right.after.length - left.after.length)[0];
      const key = exact ?? pattern?.key;
      if (!key) return null;
      const resolveTarget = (value: unknown): string | null => {
        if (typeof value === "string") {
          if (!value.startsWith("./")) return null;
          const substituted = pattern ? value.replace("*", pattern.capture) : value;
          if (selfHosted && substituted.startsWith("./dist/")) {
            const source = path.join(directory, "src");
            const filename = path.resolve(source, substituted.slice("./dist/".length));
            return isInside(source, filename) ? filename : null;
          }
          const target = path.resolve(directory, substituted);
          return isInside(directory, target) ? target : null;
        }
        if (Array.isArray(value)) {
          for (const entry of value) { const target = resolveTarget(entry); if (target) return target; }
          return null;
        }
        if (value && typeof value === "object") {
          for (const [condition, entry] of Object.entries(value)) {
            if (!["node", "import", "default"].includes(condition)) continue;
            return resolveTarget(entry);
          }
        }
        return null;
      };
      return resolveTarget(imports[key]);
    }
    const parent = path.dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

function sourceRootForSettings(settings: Settings | undefined, cwd = process.cwd(), resolverContext = contextForSettings(settings)) {
  const state = resolverState(resolverContext);
  const cacheKey = settingsCacheKey(settings, cwd, resolverContext);
  const cached = state.sourceRootCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const root = repositoryRoot(settings, cwd);
  const configuredSource = settings?.paths?.source;
  if (typeof configuredSource === "string" && configuredSource.trim() !== "") {
    const sourceRoot = path.normalize(path.resolve(root, configuredSource));
    state.sourceRootCache.set(cacheKey, sourceRoot);
    return sourceRoot;
  }

  // Configurations used directly with a rule sometimes provide only the
  // feature root. Its parent is the equivalent source root for alias paths.
  const configuredFeatures = settings?.paths?.features;
  if (
    typeof configuredFeatures === "string" &&
    configuredFeatures.trim() !== ""
  ) {
    const sourceRoot = path.normalize(
      path.dirname(path.resolve(root, configuredFeatures)),
    );
    state.sourceRootCache.set(cacheKey, sourceRoot);
    return sourceRoot;
  }
  state.sourceRootCache.set(cacheKey, root);
  return root;
}

export function featuresRootForSettings(settings: Settings | undefined, cwd = process.cwd(), resolverContext = contextForSettings(settings)): string | null {
  const state = resolverState(resolverContext);
  const cacheKey = settingsCacheKey(settings, cwd, resolverContext);
  const cached = state.featuresRootCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const configuredFeatures = settings?.paths?.features;
  if (
    typeof configuredFeatures !== "string" ||
    configuredFeatures.trim() === ""
  ) {
    state.featuresRootCache.set(cacheKey, null);
    return null;
  }
  const featuresRoot = path.normalize(
    path.resolve(repositoryRoot(settings, cwd), configuredFeatures),
  );
  state.featuresRootCache.set(cacheKey, featuresRoot);
  return featuresRoot;
}

function isInside(parentPath: string, candidatePath: string) {
  const relative = path.relative(parentPath, candidatePath);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

export function isConfiguredProjectFile(filename: string, settings: Settings | undefined, cwd = process.cwd(), resolverContext = contextForSettings(settings)): boolean {
  const state = resolverState(resolverContext);
  const candidate = absolutePath(filename, cwd);
  if (!candidate) return false;

  const rootsKey = settingsCacheKey(settings, cwd, resolverContext);
  let roots = state.projectRootsCache.get(rootsKey);
  if (roots === undefined) {
    roots = [sourceRootForSettings(settings, cwd, resolverContext)];
    const configuredPackages = settings?.paths?.packages;
    if (
      typeof configuredPackages === "string" &&
      configuredPackages.trim() !== ""
    ) {
      roots.push(
        path.normalize(
          path.resolve(repositoryRoot(settings, cwd), configuredPackages),
        ),
      );
    }
    state.projectRootsCache.set(rootsKey, roots);
  }
  return roots.some((root) => isInside(root, candidate));
}

function existingFile(candidate: string, namespace: Namespace, state: State) {
  const normalizedCandidate = path.normalize(candidate);
  const cacheKey =
    namespace === undefined
      ? normalizedCandidate
      : `${namespace}\u0000${normalizedCandidate}`;
  const cached = state.statCache.get(cacheKey);
  if (cached !== undefined) {
    state.cacheStats.statHits += 1;
    return cached;
  }

  state.cacheStats.statMisses += 1;
  let result = false;
  try {
    result = fs.statSync(normalizedCandidate).isFile();
  } catch {
    result = false;
  }
  state.statCache.set(cacheKey, result);
  return result;
}

function uniqueExistingFile(candidates: string[], namespace: Namespace, state: State, kind: string) {
  const existing = [
    ...new Set(candidates.map((candidate) => path.normalize(candidate))),
  ].filter((candidate) => existingFile(candidate, namespace, state));
  let matches = existing;
  if (kind === "type") {
    const declarations = existing.filter((file) => /\.d\.[cm]?ts$/i.test(file));
    const typedSources = existing.filter((file) => /\.(?:[cm]?ts|tsx)$/i.test(file) && !declarations.includes(file));
    matches = typedSources.length ? typedSources : declarations.length ? declarations : existing;
  }
  return matches.length === 1 ? matches[0] : null;
}

function sourceCandidates(unresolved: string, extension: string, extensionMap: ExtensionMap, kind: string) {
  const declarations: Record<string, string[]> = kind === "type" ? TYPE_EXTENSION_ALIASES : {};
  if (!extension) {
    const sourceExtensions = [
      ...new Set([
        ...SOURCE_EXTENSIONS,
        ...Object.keys(extensionMap ?? {}),
        ...Object.values(declarations).flat(),
      ]),
    ];
    return [
      ...sourceExtensions.map((candidateExtension) =>
        `${unresolved}${candidateExtension}`,
      ),
      ...sourceExtensions.map((candidateExtension) =>
        path.join(unresolved, `index${candidateExtension}`),
      ),
    ];
  }

  const normalizedExtension = extension.toLowerCase();
  const runtimeExtensions = RUNTIME_EXTENSION_ALIASES[normalizedExtension] ?? [];
  const mappedSourceExtensions = Object.entries(extensionMap ?? {})
    .filter(
      ([, specifierExtension]) =>
        typeof specifierExtension === "string" &&
        specifierExtension.toLowerCase() === normalizedExtension,
    )
    .map(([sourceExtension]) => sourceExtension);
  const declarationExtensions = declarations[normalizedExtension] ?? [];
  const candidateExtensions = [...new Set([...runtimeExtensions, ...mappedSourceExtensions, ...declarationExtensions])];
  if (candidateExtensions.length === 0) return [unresolved];
  return [
    ...candidateExtensions.map((candidateExtension) =>
      `${unresolved.slice(0, -extension.length)}${candidateExtension}`,
    ),
    unresolved,
  ];
}

/** Return the exact filesystem candidates used by the static module resolver. */
export function moduleSpecifierCandidates({
  importerPath,
  specifier,
  settings,
  extensionMap,
  dependencyKind = "value",
  cwd = process.cwd(),
  resolverContext = contextForSettings(settings),
}: ResolutionOptions = {}): { kind: string; cleanSpecifier: string; unresolved: string | null; candidates: string[]; aliasSource?: string } | null {
  if (typeof specifier !== "string") return null;
  const cleanSpecifier = specifier.startsWith("#")
    ? specifier.split("?", 1)[0]
    : stripSpecifierQueryAndHash(specifier);
  if (cleanSpecifier.startsWith("#")) {
    const unresolved = packageImportsTarget(importerPath, cleanSpecifier, cwd);
    if (!unresolved) return null;
    const extension = path.extname(unresolved) || path.posix.extname(cleanSpecifier);
    return { kind: "package-import", cleanSpecifier, unresolved, candidates: sourceCandidates(unresolved, extension, extensionMap, dependencyKind) };
  }
  const alias = normalizeAlias(settings?.alias);
  if (!isRelativeSpecifier(cleanSpecifier) && !isSchemeSpecifier(cleanSpecifier)) {
    const importer = absolutePath(importerPath, cwd);
    const root = path.resolve(cwd, settings?.repositoryRoot ?? settings?.root ?? ".");
    const projects = importer ? typeScriptPathsForFile(importer, root, resolverContext, settings?.moduleResolutionProjects ?? undefined) : [];
    const targets = [...new Set(projects.flatMap((project) => typeScriptPathTargets(cleanSpecifier, project.options, project.configPath)))];
    if (targets.length) {
      const extension = path.posix.extname(cleanSpecifier);
      return { kind: "alias", aliasSource: "typescript-paths", cleanSpecifier, unresolved: targets[0],
        candidates: [...new Set(targets.flatMap((target) => sourceCandidates(target, path.extname(target) || extension, extensionMap, dependencyKind)))] };
    }
  }
  const kind = specifierKind(cleanSpecifier, alias);
  if (!kind) return null;

  let unresolved;
  if (kind === "relative") {
    const importer = absolutePath(importerPath, cwd);
    if (!importer) return { kind, cleanSpecifier, unresolved: null, candidates: [] };
    unresolved = path.resolve(path.dirname(importer), cleanSpecifier);
  } else {
    const sourceRoot = sourceRootForSettings(settings, cwd, resolverContext);
    const aliasTarget = cleanSpecifier.slice(alias.length).replace(/^\/+/, "");
    unresolved = path.resolve(sourceRoot, aliasTarget);
  }
  const extension = path.posix.extname(cleanSpecifier);
  return {
    kind,
    cleanSpecifier,
    unresolved,
    candidates: sourceCandidates(unresolved, extension, extensionMap, dependencyKind),
  };
}

/**
 * Resolve a relative or configured-alias module specifier to one source file.
 *
 * A null result deliberately means both "not local" and "not uniquely
 * resolvable" to callers that only need a safe static decision. The result
 * object distinguishes those cases through `kind` before resolution.
 */
export function resolveModuleSpecifier({
  importerPath,
  specifier,
  settings,
  extensionMap,
  kind = "value",
  cwd = process.cwd(),
  resolverContext = contextForSettings(settings),
}: ResolutionOptions = {}): { kind: string; cleanSpecifier: string; target: string | null; unresolved?: string; aliasSource?: string; } | null {
  const state = resolverState(resolverContext);
  const namespace = settingsCacheKey(settings, cwd, resolverContext);
  const cacheKey = stableSerialize({
    cwd,
    settings: namespace,
    importerPath,
    specifier,
    extensionMap,
    kind,
  });
  const cached = state.resolveCache.get(cacheKey);
  if (cached !== undefined) {
    state.cacheStats.resolveHits += 1;
    return cached === null ? null : { ...cached };
  }

  state.cacheStats.resolveMisses += 1;
  if (typeof specifier !== "string") {
    state.resolveCache.set(cacheKey, null);
    return null;
  }

  const resolution = moduleSpecifierCandidates({ importerPath, specifier, settings, extensionMap, dependencyKind: kind, cwd, resolverContext });
  if (!resolution) {
    state.resolveCache.set(cacheKey, null);
    return null;
  }
  if (!resolution.unresolved) {
    const result = { kind: resolution.kind, cleanSpecifier: resolution.cleanSpecifier, target: null };
    state.resolveCache.set(cacheKey, result);
    return { ...result };
  }
  const target = uniqueExistingFile(resolution.candidates, namespace, state, kind);
  // Preserve the lexical destination even when no unique source file exists.
  // Impact inventories need it to retain unresolved incoming dependencies.
  const result = { kind: resolution.kind, cleanSpecifier: resolution.cleanSpecifier, target, unresolved: resolution.unresolved,
    ...(resolution.aliasSource ? { aliasSource: resolution.aliasSource } : {}) };
  state.resolveCache.set(cacheKey, result);
  return { ...result };
}

export function featureForFile(filename: string, settings: Settings | undefined, cwd = process.cwd(), resolverContext = contextForSettings(settings)): { name: string; root: string; } | null {
  const state = resolverState(resolverContext);
  const namespace = settingsCacheKey(settings, cwd, resolverContext);
  const cacheKey = stableSerialize({
    cwd,
    settings: namespace,
    filename,
  });
  const cached = state.featureCache.get(cacheKey);
  if (cached !== undefined) {
    if (cached === null) return null;
    const result = { ...cached };
    state.featureCacheNamespaces.set(result, namespace);
    Object.defineProperty(result, FEATURE_CONTEXT, { value: resolverContext });
    return result;
  }

  const featuresRoot = featuresRootForSettings(settings, cwd, resolverContext);
  const absoluteFilename = absolutePath(filename, cwd);
  if (!featuresRoot || !absoluteFilename || !isInside(featuresRoot, absoluteFilename)) {
    state.featureCache.set(cacheKey, null);
    return null;
  }

  const relative = path.relative(featuresRoot, absoluteFilename);
  const [featureName] = relative.split(path.sep);
  if (!featureName || featureName === ".") {
    state.featureCache.set(cacheKey, null);
    return null;
  }

  const moduleRoot = path.normalize(path.join(featuresRoot, featureName));
  if (!isInside(moduleRoot, absoluteFilename)) {
    state.featureCache.set(cacheKey, null);
    return null;
  }
  const result = { name: featureName, root: moduleRoot };
  state.featureCache.set(cacheKey, result);
  const publicResult = { ...result };
  state.featureCacheNamespaces.set(publicResult, namespace);
  Object.defineProperty(publicResult, FEATURE_CONTEXT, { value: resolverContext });
  return publicResult;
}

function entrypointPaths(feature: Feature, entrypoints: readonly string[], state: State) {
  const cacheKey = stableSerialize({
    feature: { name: feature?.name, root: feature?.root },
    entrypoints,
  });
  const cached = state.entrypointPathsCache.get(cacheKey);
  if (cached !== undefined) return cached.slice();

  if (!feature?.root || !Array.isArray(entrypoints)) {
    state.entrypointPathsCache.set(cacheKey, []);
    return [];
  }
  const result = entrypoints
    .filter((entrypoint): entrypoint is string => typeof entrypoint === "string" && entrypoint !== "")
    .map((entrypoint) => path.normalize(path.resolve(feature.root, entrypoint)))
    .filter((entrypoint) => isInside(feature.root, entrypoint));
  state.entrypointPathsCache.set(cacheKey, result);
  return result.slice();
}

export function isFeatureEntrypoint(
  filename: string,
  feature: Feature,
  entrypoints: readonly string[] = DEFAULT_PUBLIC_ENTRYPOINTS,
  resolverContext = feature?.[FEATURE_CONTEXT] ?? createResolverContext(),
): boolean {
  const absoluteFilename = absolutePath(filename);
  if (!absoluteFilename) return false;
  return entrypointPaths(feature, entrypoints, resolverState(resolverContext)).some(
    (entrypoint) => entrypoint === absoluteFilename,
  );
}

export function hasExistingFeatureEntrypoint(
  feature: Feature,
  entrypoints: readonly string[] = DEFAULT_PUBLIC_ENTRYPOINTS,
  namespace?: string,
  resolverContext = feature?.[FEATURE_CONTEXT] ?? createResolverContext(),
): boolean {
  const state = resolverState(resolverContext);
  if (namespace === undefined) namespace = state.featureCacheNamespaces.get(feature);
  const cacheKey = stableSerialize({
    feature: { name: feature?.name, root: feature?.root },
    entrypoints,
    namespace,
  });
  const cached = state.featureEntrypointCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const result = entrypointPaths(feature, entrypoints, state).some((entrypoint) =>
    existingFile(entrypoint, namespace, state),
  );
  state.featureEntrypointCache.set(cacheKey, result);
  return result;
}

export function firstExistingFeatureEntrypoint(
  feature: Feature,
  entrypoints: readonly string[] = DEFAULT_PUBLIC_ENTRYPOINTS,
  namespace?: string,
  resolverContext = feature?.[FEATURE_CONTEXT] ?? createResolverContext(),
): string | null {
  if (!feature?.root) return null;
  const state = resolverState(resolverContext);
  if (namespace === undefined) namespace = state.featureCacheNamespaces.get(feature);
  const existing = entrypointPaths(feature, entrypoints, state).find((entrypoint) =>
    existingFile(entrypoint, namespace, state),
  );
  return existing
    ? path.relative(feature.root, existing).split(path.sep).join("/")
    : null;
}

/** Return a snapshot of resolver cache counters without changing them. */
export function getModuleSpecifierResolverCacheStats(resolverContext: ResolverContext): { statHits: number; statMisses: number; resolveHits: number; resolveMisses: number; } {
  return { ...resolverState(resolverContext).cacheStats };
}

export function staticModuleSpecifier(source: { type?: string; value?: unknown } | null | undefined): string | null {
  return source?.type === "Literal" && typeof source.value === "string"
    ? source.value
    : null;
}
