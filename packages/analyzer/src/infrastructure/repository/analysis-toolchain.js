import { createHash } from "node:crypto";
import { createRequire, isBuiltin } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import semver from "semver";
import { CONSUMER_TYPESCRIPT_VERSION } from "#src/domain/architecture/consumer-typescript.js";

const analyzerPackageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const analyzerManifestPath = path.join(analyzerPackageRoot, "package.json");
const analyzerRuntimePath = fileURLToPath(import.meta.url);
const analyzerRuntimeRequire = createRequire(analyzerRuntimePath);
const providerNames = Object.freeze([
  ["eslint", null],
  ["knip", "knip"],
]);
const eslintRuntimePackages = Object.freeze([
  "@boundaries/elements", "@eslint/js", "@tanstack/eslint-plugin-query", "@vitest/eslint-plugin", "eslint",
  "eslint-import-resolver-typescript", "eslint-plugin-boundaries", "eslint-plugin-granular-selectors", "eslint-plugin-import-x",
  "eslint-plugin-react", "eslint-plugin-react-hooks", "eslint-plugin-react-refresh", "globals", "typescript-eslint",
]);
const runtimeExtensions = new Set([".cjs", ".cts", ".js", ".json", ".mjs", ".mts", ".node", ".ts", ".wasm"]);

function sourceFiles(directory, output = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
    const filename = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) sourceFiles(filename, output);
    else if (entry.isFile()) output.push(filename);
  }
  return output;
}

/** Hash analyzer source and its package contract on every call. */
export function computeAnalyzerSourceFingerprint(sourceDirectory = path.join(analyzerPackageRoot, "src"), manifestPath = analyzerManifestPath) {
  const hash = createHash("sha256");
  const files = [...sourceFiles(sourceDirectory), manifestPath].sort((left, right) => left.localeCompare(right));
  for (const filename of files) {
    hash.update(path.relative(analyzerPackageRoot, filename).split(path.sep).join("/")).update("\0");
    hash.update(fs.readFileSync(filename)).update("\0");
  }
  return hash.digest("hex");
}

function packageManifestForEntry(entry, expectedName) {
  let directory = path.dirname(entry);
  while (true) {
    const manifest = path.join(directory, "package.json");
    if (fs.existsSync(manifest)) {
      let value;
      try { value = JSON.parse(fs.readFileSync(manifest, "utf8")); }
      catch { return { manifest, error: `Resolved ${expectedName} package manifest is invalid JSON.` }; }
      if (value.name === expectedName) return { manifest, value };
    }
    const parent = path.dirname(directory);
    if (parent === directory) return { manifest: null, error: `Could not find the resolved ${expectedName} package manifest.` };
    directory = parent;
  }
}

function packageManifestForRequest(require, expectedName) {
  for (const nodeModules of require.resolve.paths(expectedName) ?? []) {
    const manifest = path.join(nodeModules, expectedName, "package.json");
    if (!fs.existsSync(manifest)) continue;
    try {
      const value = JSON.parse(fs.readFileSync(manifest, "utf8"));
      // npm aliases load from the requested directory while retaining the target's manifest name.
      if (typeof value.name === "string" && value.name) return { manifest, value };
      return { manifest, error: `Resolved ${expectedName} package manifest has no package name.` };
    } catch {
      return { manifest, error: `Resolved ${expectedName} package manifest is invalid JSON.` };
    }
  }
  return { manifest: null, error: `Could not find the resolved ${expectedName} package manifest.` };
}

function packageBinary(manifest, name) {
  if (!name) return null;
  const bin = manifest.bin;
  const relative = typeof bin === "string" ? bin : bin?.[name];
  return typeof relative === "string" ? path.resolve(path.dirname(manifest.__filename), relative) : null;
}

function localPath(root, filename) {
  const relative = path.relative(root, filename);
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
    ? path.resolve(filename)
    : relative.split(path.sep).join("/");
}

function providerContentFingerprint(manifestPath, entryPath, binaryPath) {
  const packageRoot = path.dirname(manifestPath);
  const files = [...new Set([manifestPath, entryPath, binaryPath].filter(Boolean))].sort((left, right) => left.localeCompare(right));
  const hash = createHash("sha256");
  for (const filename of files) {
    hash.update(path.relative(packageRoot, filename).split(path.sep).join("/")).update("\0").update(fs.readFileSync(filename)).update("\0");
  }
  return hash.digest("hex");
}

function runtimeFiles(directory, output = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const filename = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) runtimeFiles(filename, output);
    else if (entry.isFile() && runtimeExtensions.has(path.extname(entry.name).toLowerCase())) output.push(filename);
  }
  return output;
}

function runtimeDependencyIdentity({ root, require, names, packageCache }) {
  const pending = names.map((name) => ({ name, optional: false }));
  const seen = new Set();
  const packages = [];
  const errors = [];
  for (let cursor = 0; cursor < pending.length; cursor += 1) {
    const { name, optional, require: requester } = pending[cursor];
    if (isBuiltin(name)) continue;
    const dependencyRequireFrom = requester ?? require;
    const found = packageManifestForRequest(dependencyRequireFrom, name);
    if (!found.value) {
      if (!optional) errors.push({ package: name, message: found.error });
      continue;
    }
    const manifestPath = found.manifest;
    const packageRoot = path.dirname(manifestPath);
    let physicalRoot;
    try { physicalRoot = fs.realpathSync(packageRoot); }
    catch (error) {
      errors.push({ package: name, message: error instanceof Error ? error.message : String(error) });
      continue;
    }
    if (seen.has(physicalRoot)) continue;
    seen.add(physicalRoot);

    const manifest = found.value;
    let identity = packageCache.get(physicalRoot);
    if (!identity) {
      const identityFiles = [...new Set([manifestPath, ...runtimeFiles(packageRoot)])].sort((left, right) => left.localeCompare(right));
      const hash = createHash("sha256");
      try {
        for (const filename of identityFiles) {
          const relative = path.relative(packageRoot, filename).split(path.sep).join("/");
          hash.update(relative).update("\0").update(fs.readFileSync(filename)).update("\0");
        }
      } catch (error) {
        errors.push({ package: manifest.name ?? name, message: error instanceof Error ? error.message : String(error) });
        continue;
      }
      identity = { name: manifest.name ?? name, version: manifest.version ?? null, contentFingerprint: hash.digest("hex"),
        files: identityFiles.map((filename) => path.relative(packageRoot, filename).split(path.sep).join("/")) };
      packageCache.set(physicalRoot, identity);
    }
    packages.push({ ...identity, manifest: localPath(root, manifestPath) });

    const dependencyRequire = createRequire(manifestPath);
    const dependencyNames = [
      ...Object.keys(manifest.dependencies ?? {}).map((dependency) => ({ name: dependency, optional: false })),
      ...Object.keys(manifest.optionalDependencies ?? {}).map((dependency) => ({ name: dependency, optional: true })),
      ...Object.keys(manifest.peerDependencies ?? {}).map((peer) => ({ name: peer, optional: true })),
    ].sort((left, right) => left.name.localeCompare(right.name));
    for (const dependency of dependencyNames) pending.push({ ...dependency, require: dependencyRequire });
  }
  packages.sort((left, right) => left.name.localeCompare(right.name) || left.manifest.localeCompare(right.manifest));
  const uniqueErrors = [...new Map(errors.map((error) => [`${error.package}\0${error.message}`, error])).values()]
    .sort((left, right) => left.package.localeCompare(right.package) || left.message.localeCompare(right.message));
  return { coverage: "declared-package-dependency-graph", packages, errors: uniqueErrors,
    limitations: ["Undeclared dynamic package loads are not discovered; nested node_modules and non-runtime file formats are excluded."] };
}

function unresolvedProvider({ workspaceId, name, requiredRange, project, resolvedFrom, message }) {
  return { workspaceId, name, ...(project ? { project } : {}), version: null, status: "unavailable", manifest: null,
    contentFingerprint: null, requiredRange: requiredRange ?? null, compatible: null,
    ...(resolvedFrom ? { resolvedFrom } : {}), error: message };
}

function resolveProvider({ root, workspaceId, name, binaryName, requiredRange, project, require, resolvedFrom,
  runtimePackages = [name], packageCache }) {
  let entry;
  try { entry = require.resolve(name); }
  catch (error) {
    return unresolvedProvider({ workspaceId, name, requiredRange, project, resolvedFrom,
      message: error instanceof Error ? error.message : String(error) });
  }
  const found = packageManifestForEntry(entry, name);
  if (!found.value) {
    return unresolvedProvider({ workspaceId, name, requiredRange, project, resolvedFrom: localPath(root, resolvedFrom), message: found.error });
  }
  const manifest = found.value;
  const manifestPath = found.manifest;
  const version = typeof manifest.version === "string" && semver.valid(manifest.version) ? manifest.version : null;
  const binaryPath = packageBinary({ ...manifest, __filename: manifestPath }, binaryName);
  const missingBinary = binaryName && (!binaryPath || !fs.existsSync(binaryPath));
  if (!version || !fs.existsSync(entry) || missingBinary) {
    const missing = !version ? "Resolved package manifest has no valid version." :
      missingBinary ? `Resolved ${name} package has no ${binaryName} executable.` : "Resolved package entry is unavailable.";
    return { workspaceId, name, ...(project ? { project } : {}), version: version ?? manifest.version ?? null, status: "unavailable",
      manifest: localPath(root, manifestPath), contentFingerprint: null, requiredRange: requiredRange ?? null, compatible: null,
      resolvedFrom: localPath(root, resolvedFrom), error: missing };
  }
  let contentFingerprint = null;
  let readError = null;
  let runtimeDependencies = { coverage: "declared-package-dependency-graph", packages: [], errors: [],
    limitations: ["Undeclared dynamic package loads are not discovered; nested node_modules and non-runtime file formats are excluded."] };
  try {
    runtimeDependencies = runtimeDependencyIdentity({ root, require, names: runtimePackages, packageCache });
    const hash = createHash("sha256").update(providerContentFingerprint(manifestPath, entry, binaryPath));
    hash.update(JSON.stringify(runtimeDependencies.packages.map(({ name: dependency, version: dependencyVersion, manifest, contentFingerprint: fingerprint }) =>
      [dependency, dependencyVersion, manifest, fingerprint])));
    contentFingerprint = hash.digest("hex");
    if (runtimeDependencies.errors.length) readError = runtimeDependencies.errors.map(({ package: dependency, message }) =>
      `Runtime dependency ${dependency} is unavailable: ${message}`).join("; ");
  }
  catch (error) { readError = error instanceof Error ? error.message : String(error); }
  const compatible = version && requiredRange && semver.validRange(requiredRange)
    ? semver.satisfies(version, requiredRange, { includePrerelease: true }) : null;
  return { workspaceId, name, ...(project ? { project } : {}), version, status: readError ? "unavailable" : "available",
    manifest: localPath(root, manifestPath), contentFingerprint, requiredRange: requiredRange ?? null, compatible,
    resolvedFrom: localPath(root, resolvedFrom), runtimeDependencies, ...(readError ? { error: readError } : {}) };
}

function rangeFor(packageJson, name) {
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    if (typeof packageJson?.[field]?.[name] === "string") return packageJson[field][name];
  }
  return null;
}

function describeTypeScript({ root, workspaceId, project, resolvedFrom, resolveTypeScript, compilers, packageCache }) {
  const base = { workspaceId, name: "typescript", project, resolvedFrom: localPath(root, resolvedFrom),
    requiredRange: CONSUMER_TYPESCRIPT_VERSION };
  try {
    const compiler = resolveTypeScript(root, path.dirname(resolvedFrom), compilers);
    const { manifest, wrapper, platformManifest, binary, version } = compiler;
    let identity = packageCache.get(manifest);
    if (!identity) {
      const nativeRoot = path.dirname(platformManifest);
      const nativeFiles = [platformManifest, binary, ...runtimeFiles(nativeRoot)];
      const describePackage = (manifestPath, files) => {
        const directory = path.dirname(manifestPath);
        const hash = createHash("sha256");
        const relativeFiles = [...new Set(files)].sort().map((file) => {
          const relative = localPath(directory, file);
          hash.update(relative).update("\0").update(fs.readFileSync(file)).update("\0");
          return relative;
        });
        return { name: JSON.parse(fs.readFileSync(manifestPath, "utf8")).name, version,
          manifest: localPath(root, manifestPath), contentFingerprint: hash.digest("hex"), files: relativeFiles };
      };
      const packages = [describePackage(manifest, [manifest, wrapper]), describePackage(platformManifest, nativeFiles)];
      identity = { manifest: localPath(root, manifest), version, status: "available", compatible: true,
        contentFingerprint: createHash("sha256").update(JSON.stringify(packages)).digest("hex"),
        runtimeDependencies: { coverage: "declared-package-dependency-graph", packages, errors: [], limitations: [] } };
      packageCache.set(manifest, identity);
    }
    return { ...base, ...identity };
  } catch (error) {
    return { ...unresolvedProvider({ ...base, message: error.message }), version: error.actualVersion ?? null,
      compatible: error.actualVersion != null && error.actualVersion !== CONSUMER_TYPESCRIPT_VERSION ? false : null };
  }
}

function readAnalyzerManifest(errors) {
  try {
    const raw = fs.readFileSync(analyzerManifestPath, "utf8");
    const manifest = JSON.parse(raw);
    return { manifest, raw };
  } catch (error) {
    errors.push({ code: "analyzer-manifest-unavailable", message: error instanceof Error ? error.message : String(error) });
    return { manifest: null, raw: null };
  }
}

/** Describe the exact local runtimes selected by RepoAtlas provider adapters. */
export function describeAnalysisToolchain({ root, inventory, projects = [], resolveTypeScript } = {}) {
  const absoluteRoot = path.resolve(root ?? process.cwd());
  const errors = [];
  const { manifest: analyzerManifest } = readAnalyzerManifest(errors);
  let sourceFingerprint = null;
  try { sourceFingerprint = computeAnalyzerSourceFingerprint(); }
  catch (error) {
    errors.push({ code: "analyzer-source-unavailable", message: error instanceof Error ? error.message : String(error) });
  }
  const analyzer = { version: typeof analyzerManifest?.version === "string" ? analyzerManifest.version : null, sourceFingerprint };
  const providers = [];
  const packageCache = new Map();

  const compilers = new Map();
  const compilerIdentities = new Map();
  for (const project of projects ?? []) {
    const projectPath = typeof project.path === "string" ? project.path : null;
    const workspaceId = typeof project.workspaceId === "string" ? project.workspaceId :
      inventory?.nodes?.filter((node) => typeof projectPath === "string" &&
        (node.root === "." || projectPath === node.root || projectPath.startsWith(`${node.root}/`)))
        .sort((left, right) => right.root.length - left.root.length)[0]?.id ?? "$root";
    if (!projectPath) {
      providers.push(unresolvedProvider({ workspaceId, name: "typescript", requiredRange: CONSUMER_TYPESCRIPT_VERSION,
        message: "TypeScript project has no repository-relative path." }));
      continue;
    }
    providers.push(describeTypeScript({ root: absoluteRoot, workspaceId, project: projectPath,
      resolvedFrom: path.resolve(absoluteRoot, projectPath), resolveTypeScript, compilers, packageCache: compilerIdentities }));
  }

  for (const [name, binaryName] of providerNames) {
    providers.push(resolveProvider({ root: absoluteRoot, workspaceId: "$analyzer", name, binaryName,
      requiredRange: rangeFor(analyzerManifest, name), require: analyzerRuntimeRequire, resolvedFrom: analyzerRuntimePath,
      runtimePackages: name === "eslint" ? eslintRuntimePackages : [name], packageCache }));
  }

  return { node: process.version, platform: process.platform, architecture: process.arch, analyzer, providers, errors };
}
