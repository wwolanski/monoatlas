import fs from "node:fs";
import path from "node:path";

const MODULE_ROOT_FILE_PATTERN = /^index\.(?:[cm]?[jt]s|[jt]sx)$/;
const MAX_CACHE_ENTRIES = 100_000;
const packageManifestCache = new Map();
const packageDataCache = new Map();
const packageEntrypointCache = new Map();

function setBounded(cache, key, value) {
  if (cache.has(key)) cache.delete(key);
  else if (cache.size >= MAX_CACHE_ENTRIES) {
    cache.delete(cache.keys().next().value);
  }
  cache.set(key, value);
}

function stableCacheValue(value, seen = new Set()) {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value !== "object") return JSON.stringify(value);
  if (seen.has(value)) return "[Circular]";

  seen.add(value);
  if (Array.isArray(value)) {
    const result = `[${value
      .map((entry) => stableCacheValue(entry, seen))
      .join(",")}]`;
    seen.delete(value);
    return result;
  }

  const result = `{${Object.keys(value)
    .sort()
    .map(
      (key) =>
        `${JSON.stringify(key)}:${stableCacheValue(value[key], seen)}`,
    )
    .join(",")}}`;
  seen.delete(value);
  return result;
}

function cacheNamespaceFor(options) {
  const resolverCacheKey = options?.resolverCacheKey;
  if (resolverCacheKey !== undefined && resolverCacheKey !== null) {
    return `run:${stableCacheValue(resolverCacheKey)}`;
  }
  return `fallback:${stableCacheValue(options)}`;
}

function filenameCwdCacheKey(filename, cwd, options) {
  return JSON.stringify([
    cacheNamespaceFor(options),
    path.resolve(filename),
    path.resolve(cwd),
  ]);
}

export function resetModulePublicApiCaches() {
  packageManifestCache.clear();
  packageDataCache.clear();
  packageEntrypointCache.clear();
}

export function moduleRootForPublicApi(filename, options) {
  const normalized = path.resolve(filename);
  if (!MODULE_ROOT_FILE_PATTERN.test(path.basename(normalized))) return null;

  const moduleRoot = path.dirname(normalized);
  const featuresRoot = path.dirname(moduleRoot);
  if (options?.paths && Object.hasOwn(options.paths, "features")) {
    if (!options.paths.features) return null;
    const repositoryRoot = options.root ?? process.cwd();
    if (
      path.normalize(featuresRoot) !==
      path.normalize(path.resolve(repositoryRoot, options.paths.features))
    ) {
      return null;
    }
  } else {
    if (path.basename(featuresRoot) !== "features") return null;
    if (path.basename(path.dirname(featuresRoot)) !== "src") return null;
  }

  return moduleRoot;
}

function collectManifestEntrypoints(value, result = []) {
  if (typeof value === "string") {
    result.push(value);
    return result;
  }
  if (!value || typeof value !== "object") return result;
  for (const child of Object.values(value)) {
    collectManifestEntrypoints(child, result);
  }
  return result;
}

function packageManifestFor(filename, cwd, options) {
  const cacheKey = filenameCwdCacheKey(filename, cwd, options);
  if (packageManifestCache.has(cacheKey)) {
    return packageManifestCache.get(cacheKey);
  }

  const root = path.resolve(cwd);
  let directory = path.dirname(path.resolve(filename));

  while (directory === root || directory.startsWith(`${root}${path.sep}`)) {
    const manifestPath = path.join(directory, "package.json");
    if (fs.existsSync(manifestPath)) {
      setBounded(packageManifestCache, cacheKey, manifestPath);
      return manifestPath;
    }
    if (directory === root) break;
    directory = path.dirname(directory);
  }
  setBounded(packageManifestCache, cacheKey, null);
  return null;
}

function packageDataFor(manifestPath, cwd, options) {
  const cacheKey = filenameCwdCacheKey(manifestPath, cwd, options);
  if (packageDataCache.has(cacheKey)) return packageDataCache.get(cacheKey);

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    setBounded(packageDataCache, cacheKey, null);
    return null;
  }

  const entrypoints = collectManifestEntrypoints(manifest.exports);
  for (const field of ["main", "module", "types", "typings"]) {
    if (typeof manifest[field] === "string") entrypoints.push(manifest[field]);
  }

  const data = {
    entrypoints,
    packageRoot: path.dirname(manifestPath),
  };
  setBounded(packageDataCache, cacheKey, data);
  return data;
}

function isPackageEntrypoint(filename, cwd, options) {
  const cacheKey = filenameCwdCacheKey(filename, cwd, options);
  if (packageEntrypointCache.has(cacheKey)) {
    return packageEntrypointCache.get(cacheKey);
  }

  const manifestPath = packageManifestFor(filename, cwd, options);
  if (!manifestPath) {
    setBounded(packageEntrypointCache, cacheKey, false);
    return false;
  }

  const packageData = packageDataFor(manifestPath, cwd, options);
  if (!packageData) {
    setBounded(packageEntrypointCache, cacheKey, false);
    return false;
  }

  const normalizedFilename = path.normalize(path.resolve(filename));
  const result = packageData.entrypoints.some(
    (entrypoint) =>
      path.normalize(path.resolve(packageData.packageRoot, entrypoint)) ===
      normalizedFilename,
  );
  setBounded(packageEntrypointCache, cacheKey, result);
  return result;
}

export function isDesignatedPublicApi(
  filename,
  cwd = process.cwd(),
  options,
) {
  if (!filename || filename === "<input>" || filename === "<text>") {
    return false;
  }
  return (
    Boolean(moduleRootForPublicApi(filename, options)) ||
    isPackageEntrypoint(filename, cwd, options)
  );
}
