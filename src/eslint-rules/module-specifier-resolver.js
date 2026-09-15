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

export function normalizeAlias(alias) {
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

export function sourceRootForSettings(settings, cwd = process.cwd()) {
  const root = repositoryRoot(settings, cwd);
  const configuredSource = settings?.paths?.source;
  if (typeof configuredSource === "string" && configuredSource.trim() !== "") {
    return path.normalize(path.resolve(root, configuredSource));
  }

  // Configurations used directly with a rule sometimes provide only the
  // feature root. Its parent is the equivalent source root for alias paths.
  const configuredFeatures = settings?.paths?.features;
  if (
    typeof configuredFeatures === "string" &&
    configuredFeatures.trim() !== ""
  ) {
    return path.normalize(path.dirname(path.resolve(root, configuredFeatures)));
  }
  return root;
}

export function featuresRootForSettings(settings, cwd = process.cwd()) {
  const configuredFeatures = settings?.paths?.features;
  if (
    typeof configuredFeatures !== "string" ||
    configuredFeatures.trim() === ""
  ) {
    return null;
  }
  return path.normalize(
    path.resolve(repositoryRoot(settings, cwd), configuredFeatures),
  );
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

  const roots = [sourceRootForSettings(settings, cwd)];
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
  return roots.some((root) => isInside(root, candidate));
}

function existingFile(candidate) {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function uniqueExistingFile(candidates) {
  const existing = [
    ...new Set(candidates.map((candidate) => path.normalize(candidate))),
  ].filter(existingFile);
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
  if (typeof specifier !== "string") return null;

  const cleanSpecifier = stripSpecifierQueryAndHash(specifier);
  const alias = normalizeAlias(settings?.alias);
  const kind = specifierKind(cleanSpecifier, alias);
  if (!kind) return null;

  let unresolved;
  if (kind === "relative") {
    const importer = absolutePath(importerPath, cwd);
    if (!importer) return { kind, cleanSpecifier, target: null };
    unresolved = path.resolve(path.dirname(importer), cleanSpecifier);
  } else {
    const sourceRoot = sourceRootForSettings(settings, cwd);
    const aliasTarget = cleanSpecifier.slice(alias.length).replace(/^\/+/, "");
    unresolved = path.resolve(sourceRoot, aliasTarget);
  }

  const extension = path.posix.extname(cleanSpecifier);
  const target = uniqueExistingFile(
    sourceCandidates(unresolved, extension, extensionMap),
  );
  return { kind, cleanSpecifier, target };
}

export function featureForFile(filename, settings, cwd = process.cwd()) {
  const featuresRoot = featuresRootForSettings(settings, cwd);
  const absoluteFilename = absolutePath(filename, cwd);
  if (!featuresRoot || !absoluteFilename || !isInside(featuresRoot, absoluteFilename)) {
    return null;
  }

  const relative = path.relative(featuresRoot, absoluteFilename);
  const [featureName] = relative.split(path.sep);
  if (!featureName || featureName === ".") return null;

  const moduleRoot = path.normalize(path.join(featuresRoot, featureName));
  if (!isInside(moduleRoot, absoluteFilename)) return null;
  return { name: featureName, root: moduleRoot };
}

export function entrypointPaths(feature, entrypoints = DEFAULT_PUBLIC_ENTRYPOINTS) {
  if (!feature?.root || !Array.isArray(entrypoints)) return [];
  return entrypoints
    .filter((entrypoint) => typeof entrypoint === "string" && entrypoint !== "")
    .map((entrypoint) => path.normalize(path.resolve(feature.root, entrypoint)))
    .filter((entrypoint) => isInside(feature.root, entrypoint));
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
) {
  return entrypointPaths(feature, entrypoints).some(existingFile);
}

export function staticModuleSpecifier(source) {
  return source?.type === "Literal" && typeof source.value === "string"
    ? source.value
    : null;
}
