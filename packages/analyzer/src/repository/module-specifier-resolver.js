import fs from "node:fs";
import path from "node:path";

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

export const DEFAULT_PUBLIC_ENTRYPOINTS = Object.freeze([
  "index.ts",
  "index.tsx",
  "index.js",
  "index.jsx",
  "index.mts",
  "index.mjs",
  "index.cts",
  "index.cjs",
]);

export function publicEntrypointsForSettings(settings) {
  const configured = settings?.publicEntrypoints;
  if (!Array.isArray(configured) || configured.length === 0) {
    return DEFAULT_PUBLIC_ENTRYPOINTS;
  }
  return configured
    .filter((entrypoint) => typeof entrypoint === "string" && entrypoint.trim() !== "")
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

const RUNTIME_EXTENSION_ALIASES = {
  ".js": [".js", ".jsx", ".ts", ".tsx"],
  ".jsx": [".jsx", ".tsx"],
  ".mjs": [".mjs", ".mts"],
  ".cjs": [".cjs", ".cts"],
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

function createLruCache(limit) {
  const entries = new Map();

  return {
    get(key) {
      if (!entries.has(key)) return undefined;
      const value = entries.get(key);
      // Refresh the entry so frequently used imports survive large runs.
      entries.delete(key);
      entries.set(key, value);
      return value;
    },

    set(key, value) {
      if (entries.has(key)) entries.delete(key);
      entries.set(key, value);
      while (entries.size > limit) {
        entries.delete(entries.keys().next().value);
      }
    },

    clear() {
      entries.clear();
    },
  };
}

function stableSerialize(value, seen = new Set()) {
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
          `${JSON.stringify(key)}:${stableSerialize(value[key], seen)}`,
      )
      .join(",")}}`;
  }

  seen.delete(value);
  return serialized;
}

function settingsCacheValue(settings) {
  return {
    // createConfig() may provide either key. They isolate caches when a
    // long-lived ESLint process reuses otherwise identical paths.
    cacheKey: settings?.cacheKey,
    resolverCacheKey: settings?.resolverCacheKey,
    root: settings?.root,
    source: settings?.paths?.source,
    features: settings?.paths?.features,
    packages: settings?.paths?.packages,
    alias: settings?.alias,
  };
}

function sameSettingsCacheValue(left, right) {
  return Object.keys(right).every((key) => left[key] === right[key]);
}

let settingsKeyCache = new WeakMap();

function settingsCacheKey(settings, cwd) {
  if (
    settings !== null &&
    (typeof settings === "object" || typeof settings === "function")
  ) {
    let keysByCwd = settingsKeyCache.get(settings);
    if (!keysByCwd) {
      keysByCwd = new Map();
      settingsKeyCache.set(settings, keysByCwd);
    }
    const cached = keysByCwd.get(cwd);
    const currentValue = settingsCacheValue(settings);
    if (cached && sameSettingsCacheValue(cached.value, currentValue)) {
      return cached.key;
    }

    const key = stableSerialize({ cwd, settings: currentValue });
    keysByCwd.set(cwd, { key, value: currentValue });
    return key;
  }

  return stableSerialize({ cwd, settings: settingsCacheValue(settings) });
}

const statCache = createLruCache(CACHE_LIMITS.stat);
const resolveCache = createLruCache(CACHE_LIMITS.resolve);
const sourceRootCache = createLruCache(CACHE_LIMITS.sourceRoot);
const featuresRootCache = createLruCache(CACHE_LIMITS.featuresRoot);
const projectRootsCache = createLruCache(CACHE_LIMITS.projectRoots);
const featureCache = createLruCache(CACHE_LIMITS.feature);
const entrypointPathsCache = createLruCache(CACHE_LIMITS.entrypointPaths);
const featureEntrypointCache = createLruCache(CACHE_LIMITS.featureEntrypoint);

const cacheStats = {
  statHits: 0,
  statMisses: 0,
  resolveHits: 0,
  resolveMisses: 0,
};

let featureCacheNamespaces = new WeakMap();

export function isRelativeSpecifier(value) {
  return typeof value === "string" && RELATIVE_SPECIFIER.test(value);
}

export function stripSpecifierQueryAndHash(value) {
  if (typeof value !== "string") return "";
  const suffixStart = value.search(/[?#]/);
  return suffixStart === -1 ? value : value.slice(0, suffixStart);
}

export function hasSpecifierExtension(value) {
  const cleanSpecifier = stripSpecifierQueryAndHash(value);
  const extension = path.posix.extname(cleanSpecifier);
  return extension !== "" && extension !== ".";
}

function normalizeAlias(alias) {
  if (typeof alias !== "string") return "";
  return alias.trim().replace(/\/+$/, "");
}

export function isConfiguredAliasSpecifier(value, alias) {
  const normalizedAlias = normalizeAlias(alias);
  if (!normalizedAlias || typeof value !== "string") return false;
  return (
    value === normalizedAlias || value.startsWith(`${normalizedAlias}/`)
  );
}

function isSchemeSpecifier(value) {
  return (
    value.startsWith("//") ||
    value.startsWith("/") ||
    URL_SPECIFIER.test(value)
  );
}

function specifierKind(value, alias) {
  if (isRelativeSpecifier(value)) return "relative";
  if (isSchemeSpecifier(value)) return null;
  if (isConfiguredAliasSpecifier(value, alias)) return "alias";
  return null;
}

function absolutePath(filename, cwd = process.cwd()) {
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

function repositoryRoot(settings, cwd = process.cwd()) {
  const configuredRoot = settings?.root;
  return path.resolve(
    cwd,
    typeof configuredRoot === "string" && configuredRoot !== ""
      ? configuredRoot
      : ".",
  );
}

function sourceRootForSettings(settings, cwd = process.cwd()) {
  const cacheKey = settingsCacheKey(settings, cwd);
  const cached = sourceRootCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const root = repositoryRoot(settings, cwd);
  const configuredSource = settings?.paths?.source;
  if (typeof configuredSource === "string" && configuredSource.trim() !== "") {
    const sourceRoot = path.normalize(path.resolve(root, configuredSource));
    sourceRootCache.set(cacheKey, sourceRoot);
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
    sourceRootCache.set(cacheKey, sourceRoot);
    return sourceRoot;
  }
  sourceRootCache.set(cacheKey, root);
  return root;
}

export function featuresRootForSettings(settings, cwd = process.cwd()) {
  const cacheKey = settingsCacheKey(settings, cwd);
  const cached = featuresRootCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const configuredFeatures = settings?.paths?.features;
  if (
    typeof configuredFeatures !== "string" ||
    configuredFeatures.trim() === ""
  ) {
    featuresRootCache.set(cacheKey, null);
    return null;
  }
  const featuresRoot = path.normalize(
    path.resolve(repositoryRoot(settings, cwd), configuredFeatures),
  );
  featuresRootCache.set(cacheKey, featuresRoot);
  return featuresRoot;
}

function isInside(parentPath, candidatePath) {
  const relative = path.relative(parentPath, candidatePath);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

export function isConfiguredProjectFile(filename, settings, cwd = process.cwd()) {
  const candidate = absolutePath(filename, cwd);
  if (!candidate) return false;

  const rootsKey = settingsCacheKey(settings, cwd);
  let roots = projectRootsCache.get(rootsKey);
  if (roots === undefined) {
    roots = [sourceRootForSettings(settings, cwd)];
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
    projectRootsCache.set(rootsKey, roots);
  }
  return roots.some((root) => isInside(root, candidate));
}

function existingFile(candidate, namespace) {
  const normalizedCandidate = path.normalize(candidate);
  const cacheKey =
    namespace === undefined
      ? normalizedCandidate
      : `${namespace}\u0000${normalizedCandidate}`;
  const cached = statCache.get(cacheKey);
  if (cached !== undefined) {
    cacheStats.statHits += 1;
    return cached;
  }

  cacheStats.statMisses += 1;
  let result = false;
  try {
    result = fs.statSync(normalizedCandidate).isFile();
  } catch {
    result = false;
  }
  statCache.set(cacheKey, result);
  return result;
}

function uniqueExistingFile(candidates, namespace) {
  const existing = [
    ...new Set(candidates.map((candidate) => path.normalize(candidate))),
  ].filter((candidate) => existingFile(candidate, namespace));
  return existing.length === 1 ? existing[0] : null;
}

function sourceCandidates(unresolved, extension, extensionMap) {
  if (!extension) {
    const sourceExtensions = [
      ...new Set([
        ...SOURCE_EXTENSIONS,
        ...Object.keys(extensionMap ?? {}),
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
  const candidateExtensions = [
    ...new Set([...runtimeExtensions, ...mappedSourceExtensions]),
  ];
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
  cwd = process.cwd(),
} = {}) {
  if (typeof specifier !== "string") return null;
  const cleanSpecifier = stripSpecifierQueryAndHash(specifier);
  const alias = normalizeAlias(settings?.alias);
  const kind = specifierKind(cleanSpecifier, alias);
  if (!kind) return null;

  let unresolved;
  if (kind === "relative") {
    const importer = absolutePath(importerPath, cwd);
    if (!importer) return { kind, cleanSpecifier, unresolved: null, candidates: [] };
    unresolved = path.resolve(path.dirname(importer), cleanSpecifier);
  } else {
    const sourceRoot = sourceRootForSettings(settings, cwd);
    const aliasTarget = cleanSpecifier.slice(alias.length).replace(/^\/+/, "");
    unresolved = path.resolve(sourceRoot, aliasTarget);
  }
  const extension = path.posix.extname(cleanSpecifier);
  return {
    kind,
    cleanSpecifier,
    unresolved,
    candidates: sourceCandidates(unresolved, extension, extensionMap),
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
  cwd = process.cwd(),
} = {}) {
  const namespace = settingsCacheKey(settings, cwd);
  const cacheKey = stableSerialize({
    cwd,
    settings: namespace,
    importerPath,
    specifier,
    extensionMap,
  });
  const cached = resolveCache.get(cacheKey);
  if (cached !== undefined) {
    cacheStats.resolveHits += 1;
    return cached === null ? null : { ...cached };
  }

  cacheStats.resolveMisses += 1;
  if (typeof specifier !== "string") {
    resolveCache.set(cacheKey, null);
    return null;
  }

  const resolution = moduleSpecifierCandidates({ importerPath, specifier, settings, extensionMap, cwd });
  if (!resolution) {
    resolveCache.set(cacheKey, null);
    return null;
  }
  if (!resolution.unresolved) {
    const result = { kind: resolution.kind, cleanSpecifier: resolution.cleanSpecifier, target: null };
    resolveCache.set(cacheKey, result);
    return { ...result };
  }
  const target = uniqueExistingFile(resolution.candidates, namespace);
  // Preserve the lexical destination even when no unique source file exists.
  // Impact inventories need it to retain unresolved incoming dependencies.
  const result = { kind: resolution.kind, cleanSpecifier: resolution.cleanSpecifier, target, unresolved: resolution.unresolved };
  resolveCache.set(cacheKey, result);
  return { ...result };
}

export function featureForFile(filename, settings, cwd = process.cwd()) {
  const namespace = settingsCacheKey(settings, cwd);
  const cacheKey = stableSerialize({
    cwd,
    settings: namespace,
    filename,
  });
  const cached = featureCache.get(cacheKey);
  if (cached !== undefined) {
    if (cached === null) return null;
    const result = { ...cached };
    featureCacheNamespaces.set(result, namespace);
    return result;
  }

  const featuresRoot = featuresRootForSettings(settings, cwd);
  const absoluteFilename = absolutePath(filename, cwd);
  if (!featuresRoot || !absoluteFilename || !isInside(featuresRoot, absoluteFilename)) {
    featureCache.set(cacheKey, null);
    return null;
  }

  const relative = path.relative(featuresRoot, absoluteFilename);
  const [featureName] = relative.split(path.sep);
  if (!featureName || featureName === ".") {
    featureCache.set(cacheKey, null);
    return null;
  }

  const moduleRoot = path.normalize(path.join(featuresRoot, featureName));
  if (!isInside(moduleRoot, absoluteFilename)) {
    featureCache.set(cacheKey, null);
    return null;
  }
  const result = { name: featureName, root: moduleRoot };
  featureCache.set(cacheKey, result);
  const publicResult = { ...result };
  featureCacheNamespaces.set(publicResult, namespace);
  return publicResult;
}

function entrypointPaths(feature, entrypoints = DEFAULT_PUBLIC_ENTRYPOINTS) {
  const cacheKey = stableSerialize({
    feature: { name: feature?.name, root: feature?.root },
    entrypoints,
  });
  const cached = entrypointPathsCache.get(cacheKey);
  if (cached !== undefined) return cached.slice();

  if (!feature?.root || !Array.isArray(entrypoints)) {
    entrypointPathsCache.set(cacheKey, []);
    return [];
  }
  const result = entrypoints
    .filter((entrypoint) => typeof entrypoint === "string" && entrypoint !== "")
    .map((entrypoint) => path.normalize(path.resolve(feature.root, entrypoint)))
    .filter((entrypoint) => isInside(feature.root, entrypoint));
  entrypointPathsCache.set(cacheKey, result);
  return result.slice();
}

export function isFeatureEntrypoint(
  filename,
  feature,
  entrypoints = DEFAULT_PUBLIC_ENTRYPOINTS,
) {
  const absoluteFilename = absolutePath(filename);
  if (!absoluteFilename) return false;
  return entrypointPaths(feature, entrypoints).some(
    (entrypoint) => entrypoint === absoluteFilename,
  );
}

export function hasExistingFeatureEntrypoint(
  feature,
  entrypoints = DEFAULT_PUBLIC_ENTRYPOINTS,
  namespace = featureCacheNamespaces.get(feature),
) {
  const cacheKey = stableSerialize({
    feature: { name: feature?.name, root: feature?.root },
    entrypoints,
    namespace,
  });
  const cached = featureEntrypointCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const result = entrypointPaths(feature, entrypoints).some((entrypoint) =>
    existingFile(entrypoint, namespace),
  );
  featureEntrypointCache.set(cacheKey, result);
  return result;
}

export function firstExistingFeatureEntrypoint(
  feature,
  entrypoints = DEFAULT_PUBLIC_ENTRYPOINTS,
  namespace = featureCacheNamespaces.get(feature),
) {
  if (!feature?.root) return null;
  const existing = entrypointPaths(feature, entrypoints).find((entrypoint) =>
    existingFile(entrypoint, namespace),
  );
  return existing
    ? path.relative(feature.root, existing).split(path.sep).join("/")
    : null;
}

/** Clear resolver caches between tests or benchmark scenarios. */
export function resetModuleSpecifierResolverCaches() {
  statCache.clear();
  resolveCache.clear();
  sourceRootCache.clear();
  featuresRootCache.clear();
  projectRootsCache.clear();
  featureCache.clear();
  entrypointPathsCache.clear();
  featureEntrypointCache.clear();
  settingsKeyCache = new WeakMap();
  featureCacheNamespaces = new WeakMap();
  cacheStats.statHits = 0;
  cacheStats.statMisses = 0;
  cacheStats.resolveHits = 0;
  cacheStats.resolveMisses = 0;
}

/** Return a snapshot of resolver cache counters without changing them. */
export function getModuleSpecifierResolverCacheStats() {
  return { ...cacheStats };
}

export function staticModuleSpecifier(source) {
  return source?.type === "Literal" && typeof source.value === "string"
    ? source.value
    : null;
}
