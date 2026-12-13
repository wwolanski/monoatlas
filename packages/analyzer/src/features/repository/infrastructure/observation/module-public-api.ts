import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { packageFeatureAt, packageFeatureEntries } from "#src/features/architecture/index.js";
import type { Settings } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";
import {
  publicEntrypointsForSettings,
} from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";
import { packageForFile } from "#src/features/repository/infrastructure/observation/package-context.js";
import type { Manifest } from "#src/features/repository/infrastructure/observation/package-inventory.js";
import type { ResolverContext } from "#src/features/repository/infrastructure/observation/resolver-context.js";
import { createResolverContext } from "#src/features/repository/infrastructure/observation/resolver-context.js";

type Policy = {enabled?: boolean; packages?: Record<string, { enabled?: boolean; sourceEntrypoints?: readonly string[] }>};
type Options = Settings & Parameters<typeof packageForFile>[1] & { packagePolicy?: Policy };
type Cached = Options & { resolverContext: ResolverContext };
type Compiler = ReturnType<typeof packageCompilerOptions>;
type OptionalPolicy = Policy | undefined;




const MAX_CACHE_ENTRIES = 100_000;

function isOutsideDirectory(directory: string, candidate: string) {
  const relative = path.relative(directory, candidate);
  return (
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  );
}

function setBounded<T>(cache: Map<string, T>, key: string, value: T) {
  if (cache.has(key)) cache.delete(key);
  else if (cache.size >= MAX_CACHE_ENTRIES) {
    cache.delete(cache.keys().next().value!);
  }
  cache.set(key, value);
}

function stableCacheValue(value: unknown, seen = new Set<object>()): string {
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
        `${JSON.stringify(key)}:${stableCacheValue((value as Record<string, unknown>)[key], seen)}`,
    )
    .join(",")}}`;
  seen.delete(value);
  return result;
}

function filenameCwdCacheKey(filename: string, cwd: string, options: Options) {
  const { root, paths, publicEntrypoints, packagePolicy } = options ?? {};
  return JSON.stringify([
    stableCacheValue({ root, paths, publicEntrypoints, packagePolicy }),
    path.resolve(filename),
    path.resolve(cwd),
  ]);
}

function publicApiCaches(options: Cached) {
  return options.resolverContext.cache("module-public-api", () => ({
    packageManifestCache: new Map<string, string | null>(),
    packageDataCache: new Map<string, {packageRoot: string; entrypoints: string[]} | null>(),
    packageEntrypointCache: new Map<string, boolean>(),
  }));
}

export function moduleRootForPublicApi(filename: string, options?: Options): string | null {
  const normalized = path.resolve(filename);
  if (options?.paths?.packages && options.packagePolicy?.enabled !== false) {
    const owner = packageForFile(normalized, options);
    if (owner?.policy.layout === "feature-layered") {
      if (!owner.policy.enabled) return null;
      const relative = normalizeRelativePath(path.relative(owner.root, normalized));
      const feature = packageFeatureAt(owner.policy, relative);
      return feature && packageFeatureEntries(owner.policy, feature).includes(relative)
        ? path.dirname(normalized) : null;
    }
  }
  let featuresRoot = null;
  if (options?.paths && Object.hasOwn(options.paths, "features")) {
    if (!options.paths.features) return null;
    const repositoryRoot = options.root ?? process.cwd();
    featuresRoot = path.normalize(
      path.resolve(repositoryRoot, options.paths.features),
    );
  } else {
    let candidate = path.dirname(normalized);
    while (candidate !== path.dirname(candidate)) {
      if (
        path.basename(candidate) === "features" &&
        path.basename(path.dirname(candidate)) === "src"
      ) {
        featuresRoot = candidate;
        break;
      }
      candidate = path.dirname(candidate);
    }
  }

  if (!featuresRoot) return null;
  const relative = path.relative(featuresRoot, normalized);
  if (!relative || isOutsideDirectory(featuresRoot, normalized)) {
    return null;
  }
  const [featureName, ...entrypointSegments] = relative.split(path.sep);
  if (!featureName || entrypointSegments.length === 0) return null;

  const entrypoint = entrypointSegments.join("/");
  const publicEntrypoints = publicEntrypointsForSettings(options);
  if (!publicEntrypoints.includes(entrypoint)) return null;

  const moduleRoot = path.join(featuresRoot, featureName);
  const moduleRelative = path.relative(moduleRoot, normalized);
  if (!moduleRelative || isOutsideDirectory(moduleRoot, normalized)) {
    return null;
  }
  return moduleRoot;
}

function collectManifestEntrypoints(value: unknown, result: string[] = []) {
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

function normalizeRelativePath(value: string) {
  return path.posix.normalize(String(value).replaceAll("\\", "/"));
}

function packagePolicyFor(packageRoot: string, repositoryRoot: string, packagePolicy: OptionalPolicy) {
  const relativeRoot = normalizeRelativePath(
    path.relative(repositoryRoot, packageRoot),
  );
  const policy = packagePolicy?.packages?.[relativeRoot];
  return {
    enabled: packagePolicy?.enabled !== false && policy?.enabled !== false,
    entry: policy ?? null,
  };
}

function readPackageManifest(packageRoot: string): Manifest | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8")) as Manifest;
  } catch {
    return null;
  }
}

function sourceEntrypointsFromManifest(packageRoot: string, manifest: Manifest) {
  const targets = collectManifestEntrypoints(manifest.exports);
  for (const field of ["main", "module", "types", "typings"]) {
    if (typeof manifest[field] === "string") targets.push(manifest[field]);
  }
  return [...new Set(targets)]
    .filter((target) =>
      /\.(?:[cm]?tsx?|[cm]?jsx?)$/.test(target) &&
      !/\.d\.[cm]?ts$/.test(target),
    )
    .map((target) => path.resolve(packageRoot, target));
}

function isInsideDirectory(directory: string, candidate: string) {
  const relative = path.relative(directory, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function packageCompilerOptions(packageRoot: string) {
  for (const name of ["tsconfig.build.json", "tsconfig.json"]) {
    const configPath = path.join(packageRoot, name);
    if (!fs.existsSync(configPath)) continue;
    try {
      const read = ts.readConfigFile(configPath, (file) => ts.sys.readFile(file));
      if (read.error) continue;
      const parsed = ts.parseJsonConfigFileContent(
        read.config,
        ts.sys,
        packageRoot,
        undefined,
        configPath,
      );
      const rootDir = parsed.options.rootDir;
      const outDir = parsed.options.outDir;
      if (rootDir && outDir) {
        return {
          rootDir,
          outDir,
          sourceFiles: new Set(parsed.fileNames.map((file) => path.normalize(file))),
        };
      }
    } catch {
      // A malformed package tsconfig must not make public API classification fail.
    }
  }
  return null;
}

function sourceCandidatesForOutput(outputFile: string) {
  const basename = path.basename(outputFile);
  let stem = basename;
  let extensions;
  if (basename.endsWith(".d.mts")) {
    stem = basename.slice(0, -".d.mts".length);
    extensions = [".mts"];
  } else if (basename.endsWith(".d.cts")) {
    stem = basename.slice(0, -".d.cts".length);
    extensions = [".cts"];
  } else if (basename.endsWith(".d.ts")) {
    stem = basename.slice(0, -".d.ts".length);
    extensions = [".ts", ".tsx"];
  } else {
    const extension = path.extname(basename);
    stem = basename.slice(0, -extension.length);
    extensions = extension === ".mjs"
      ? [".mts", ".mjs"]
      : extension === ".cjs"
        ? [".cts", ".cjs"]
        : [".ts", ".tsx", ".js", ".jsx"];
  }
  return extensions.map((extension) => path.join(path.dirname(outputFile), `${stem}${extension}`));
}

function sourceEntrypointForOutput(packageRoot: string, target: string, compilerOptions: Compiler) {
  const absoluteTarget = path.resolve(packageRoot, target);
  const directRelative = path.relative(packageRoot, absoluteTarget);
  if (
    !directRelative.startsWith("..") &&
    !path.isAbsolute(directRelative) &&
    (!compilerOptions || !isInsideDirectory(compilerOptions.outDir, absoluteTarget)) &&
    /\.(?:[cm]?tsx?|[cm]?jsx?)$/.test(absoluteTarget) &&
    !/\.d\.[cm]?ts$/.test(absoluteTarget) &&
    fs.existsSync(absoluteTarget)
  ) {
    return absoluteTarget;
  }

  if (!compilerOptions) return null;
  const relativeOutput = path.relative(compilerOptions.outDir, absoluteTarget);
  if (
    relativeOutput === "" ||
    relativeOutput.startsWith("..") ||
    path.isAbsolute(relativeOutput)
  ) {
    return null;
  }
  const sourceStem = path.resolve(compilerOptions.rootDir, relativeOutput);
  const candidates = sourceCandidatesForOutput(sourceStem).filter((candidate) =>
    fs.existsSync(candidate) && compilerOptions.sourceFiles.has(path.normalize(candidate)),
  );
  return candidates.length === 1 ? candidates[0] : null;
}

function emittedPathsForSource(sourceFile: string, packageRoot: string, rootDir: string, outDir: string) {
  const relative = path.relative(rootDir, sourceFile);
  const extension = path.extname(relative);
  const stem = relative.slice(0, -extension.length);
  const outputs = {
    ".ts": [".js", ".d.ts"],
    ".tsx": [".js", ".d.ts"],
    ".mts": [".mjs", ".d.mts"],
    ".cts": [".cjs", ".d.cts"],
    ".js": [".js"],
    ".jsx": [".js"],
    ".mjs": [".mjs"],
    ".cjs": [".cjs"],
  }[extension] ?? [];
  return outputs.map((outputExtension) =>
    normalizeRelativePath(
      path.relative(
        packageRoot,
        path.join(outDir, `${stem}${outputExtension}`),
      ),
    ),
  );
}

function sourceFilesUnder(directory: string, ignoredDirectory: string, result: string[] = []) {
  if (!fs.existsSync(directory)) return result;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const entryPath = path.join(directory, entry.name);
    if (
      entry.isDirectory() &&
      !(ignoredDirectory && isInsideDirectory(ignoredDirectory, entryPath))
    ) {
      sourceFilesUnder(entryPath, ignoredDirectory, result);
    }
    else if (
      /\.(?:[cm]?[jt]sx?)$/.test(entry.name) &&
      !/\.d\.[cm]?ts$/.test(entry.name)
    ) {
      result.push(entryPath);
    }
  }
  return result;
}

function sourceEntrypointsForWildcard(packageRoot: string, target: string, compilerOptions: Compiler) {
  if (!compilerOptions || target.indexOf("*") !== target.lastIndexOf("*")) return [];
  const [prefix, suffix] = target.split("*");
  const normalizedPatternPrefix = normalizeRelativePath(prefix);
  const normalizedPatternSuffix = suffix.replaceAll("\\", "/");
  const sourcesByOutput = new Map<string, string[]>();
  for (const sourceFile of sourceFilesUnder(
    compilerOptions.rootDir,
    compilerOptions.outDir,
  )) {
    if (!compilerOptions.sourceFiles.has(path.normalize(sourceFile))) continue;
    for (const output of emittedPathsForSource(
      sourceFile,
      packageRoot,
      compilerOptions.rootDir,
      compilerOptions.outDir,
    )) {
      const normalized = normalizeRelativePath(output);
      const sources = sourcesByOutput.get(normalized) ?? [];
      sources.push(sourceFile);
      sourcesByOutput.set(normalized, sources);
    }
  }
  const publicSources = new Set<string>();
  for (const [output, sources] of sourcesByOutput) {
    const matchesPattern =
      output.startsWith(normalizedPatternPrefix) &&
      output.endsWith(normalizedPatternSuffix) &&
      output.length >= normalizedPatternPrefix.length + normalizedPatternSuffix.length;
    if (matchesPattern && sources.length === 1) publicSources.add(sources[0]);
  }
  return [...publicSources];
}

/** Discover source files that implement a package's manifest public entrypoints. */
export function discoverPackageSourceEntrypoints(
  packageRoot: string,
  { repositoryRoot = packageRoot, packagePolicy }: { repositoryRoot?: string; packagePolicy?: Policy } = {},
): string[] {
  const absolutePackageRoot = path.resolve(packageRoot);
  const absoluteRepositoryRoot = path.resolve(repositoryRoot);
  const packageConfiguration = packagePolicyFor(
    absolutePackageRoot,
    absoluteRepositoryRoot,
    packagePolicy,
  );

  const manifest = readPackageManifest(absolutePackageRoot);
  if (!manifest) return [];
  const compilerOptions = packageCompilerOptions(absolutePackageRoot);
  const directEntrypoints = sourceEntrypointsFromManifest(absolutePackageRoot, manifest)
    .filter((entrypoint) =>
      !compilerOptions || !isInsideDirectory(compilerOptions.outDir, entrypoint),
    );
  if (!packageConfiguration.enabled) return [...new Set(directEntrypoints)];

  const policy = packageConfiguration.entry;
  const configuredEntrypoints = policy && Array.isArray(policy.sourceEntrypoints)
    ? [...new Set<string>(policy.sourceEntrypoints)]
      .map((entrypoint) => path.resolve(absolutePackageRoot, entrypoint))
      .filter((entrypoint) => {
        const relative = path.relative(absolutePackageRoot, entrypoint);
        return !relative.startsWith("..") && !path.isAbsolute(relative) && fs.existsSync(entrypoint);
      })
    : [];

  const mappedEntrypoints = collectManifestEntrypoints(manifest.exports);
  for (const field of ["main", "module", "types", "typings"]) {
    if (typeof manifest[field] === "string") mappedEntrypoints.push(manifest[field]);
  }
  for (const target of mappedEntrypoints) {
    if (target.includes("*")) {
      directEntrypoints.push(
        ...sourceEntrypointsForWildcard(absolutePackageRoot, target, compilerOptions),
      );
      continue;
    }
    const mapped = sourceEntrypointForOutput(absolutePackageRoot, target, compilerOptions);
    if (mapped) directEntrypoints.push(mapped);
  }
  return [...new Set([...directEntrypoints, ...configuredEntrypoints])];
}

function packageManifestFor(filename: string, cwd: string, options: Cached) {
  const { packageManifestCache } = publicApiCaches(options);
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

function packageDataFor(manifestPath: string, cwd: string, options: Cached) {
  const { packageDataCache } = publicApiCaches(options);
  const cacheKey = filenameCwdCacheKey(manifestPath, cwd, options);
  if (packageDataCache.has(cacheKey)) return packageDataCache.get(cacheKey);

  try {
    JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    setBounded(packageDataCache, cacheKey, null);
    return null;
  }

  const data = {
    packageRoot: path.dirname(manifestPath),
    entrypoints: discoverPackageSourceEntrypoints(path.dirname(manifestPath), {
      repositoryRoot: options?.root ?? cwd,
      packagePolicy: options?.packagePolicy,
    }),
  };
  setBounded(packageDataCache, cacheKey, data);
  return data;
}

function isPackageEntrypoint(filename: string, cwd: string, options: Cached) {
  const { packageEntrypointCache } = publicApiCaches(options);
  const cacheKey = filenameCwdCacheKey(filename, cwd, options);
  if (packageEntrypointCache.has(cacheKey)) {
    return packageEntrypointCache.get(cacheKey)!;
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
  filename: string,
  cwd = process.cwd(),
  options: Options = {},
): boolean {
  const resolved = { ...options, resolverContext: options?.resolverContext ?? createResolverContext() };
  if (!filename || filename === "<input>" || filename === "<text>") {
    return false;
  }
  return (
    Boolean(moduleRootForPublicApi(filename, options)) ||
    isPackageEntrypoint(filename, cwd, resolved)
  );
}
