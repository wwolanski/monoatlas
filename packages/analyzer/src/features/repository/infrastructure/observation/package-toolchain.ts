import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import semver from "semver";

import type { Manifest } from "#src/features/repository/infrastructure/observation/package-inventory.js";

type ManifestResult = {manifest: string; value: Manifest; error?: undefined} | {manifest: string | null; error: string; value?: undefined};
interface Identity { name: string; version: string | null; contentFingerprint: string; files: string[] }

const runtimeExtensions = new Set([".cjs", ".cts", ".js", ".json", ".mjs", ".mts", ".node", ".ts", ".wasm"]);

function packageManifestForEntry(entry: string, expectedName: string): ManifestResult {
  let directory = path.dirname(entry);
  while (true) {
    const manifest = path.join(directory, "package.json");
    if (fs.existsSync(manifest)) {
      let value;
      try { value = JSON.parse(fs.readFileSync(manifest, "utf8")) as Manifest; }
      catch { return { manifest, error: `Resolved ${expectedName} package manifest is invalid JSON.` }; }
      if (value.name === expectedName) return { manifest, value };
    }
    const parent = path.dirname(directory);
    if (parent === directory) return { manifest: null, error: `Could not find the resolved ${expectedName} package manifest.` };
    directory = parent;
  }
}

function packageManifestForRequest(require: NodeJS.Require, expectedName: string): ManifestResult {
  for (const nodeModules of require.resolve.paths(expectedName) ?? []) {
    const manifest = path.join(nodeModules, expectedName, "package.json");
    if (!fs.existsSync(manifest)) continue;
    try {
      const value = JSON.parse(fs.readFileSync(manifest, "utf8")) as Manifest;
      // npm aliases load from the requested directory while retaining the target's manifest name.
      if (typeof value.name === "string" && value.name) return { manifest, value };
      return { manifest, error: `Resolved ${expectedName} package manifest has no package name.` };
    } catch {
      return { manifest, error: `Resolved ${expectedName} package manifest is invalid JSON.` };
    }
  }
  return { manifest: null, error: `Could not find the resolved ${expectedName} package manifest.` };
}

function packageBinary(manifest: Manifest & {__filename: string}, name?: string) {
  if (!name) return null;
  const bin = manifest.bin;
  const relative = typeof bin === "string" ? bin : bin?.[name];
  return typeof relative === "string" ? path.resolve(path.dirname(manifest.__filename), relative) : null;
}

export function toolchainPath(root: string, filename: string): string {
  const relative = path.relative(root, filename);
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
    ? path.resolve(filename)
    : relative.split(path.sep).join("/");
}

function providerContentFingerprint(manifestPath: string, entryPath: string, binaryPath: string | null) {
  const packageRoot = path.dirname(manifestPath);
  const files = [...new Set([manifestPath, entryPath, binaryPath].filter((file) => file !== null))].sort((left, right) => left.localeCompare(right));
  const hash = createHash("sha256");
  for (const filename of files) {
    hash.update(path.relative(packageRoot, filename).split(path.sep).join("/")).update("\0").update(fs.readFileSync(filename)).update("\0");
  }
  return hash.digest("hex");
}

export function runtimeFiles(directory: string, output: string[] = []): string[] {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const filename = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) runtimeFiles(filename, output);
    else if (entry.isFile() && runtimeExtensions.has(path.extname(entry.name).toLowerCase())) output.push(filename);
  }
  return output;
}

function runtimeDependencyIdentity({ root, require, names, packageCache }: {root: string; require: NodeJS.Require; names: readonly string[]; packageCache: Map<string, Identity>}) {
  const pending: {name: string; optional: boolean; require?: NodeJS.Require}[] = names.map((name) => ({ name, optional: false }));
  const seen = new Set<string>();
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
    packages.push({ ...identity, manifest: toolchainPath(root, manifestPath) });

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

interface UnavailableProvider {
  workspaceId: string; name: string; project?: string; resolvedFrom?: string;
  version: null; status: "unavailable"; manifest: null; contentFingerprint: null;
  requiredRange: string | null; compatible: null; error: string;
}

interface PackageTool {
  workspaceId: string; name: string; version: string | null; status: "unavailable" | "available";
  manifest: string; contentFingerprint: string | null; requiredRange: string | null;
  compatible: boolean | null; resolvedFrom: string;
  runtimeDependencies?: ReturnType<typeof runtimeDependencyIdentity>; error?: string;
}

export function unresolvedProvider({ workspaceId, name, requiredRange, project, resolvedFrom, message }: { workspaceId: string; name: string; requiredRange?: string | null; project?: string; resolvedFrom?: string; message: string }): UnavailableProvider {
  return { workspaceId, name, ...(project ? { project } : {}), version: null, status: "unavailable", manifest: null,
    contentFingerprint: null, requiredRange: requiredRange ?? null, compatible: null,
    ...(resolvedFrom ? { resolvedFrom } : {}), error: message };
}

export function describePackageTool({ root, name, binaryName, runtimePackages = [name], adapter, analyzerManifest, packageCache }: { root: string; name: string; binaryName?: string; runtimePackages?: readonly string[]; adapter: URL; analyzerManifest: Manifest | null; packageCache: Map<string, Identity> }): PackageTool | UnavailableProvider {
  const workspaceId = "$analyzer";
  const requiredRange = rangeFor(analyzerManifest, name);
  const resolvedFrom = fileURLToPath(adapter);
  const require = createRequire(adapter);
  let entry;
  try { entry = require.resolve(name); }
  catch (error) {
    return unresolvedProvider({ workspaceId, name, requiredRange, resolvedFrom: toolchainPath(root, resolvedFrom),
      message: error instanceof Error ? error.message : String(error) });
  }
  const found = packageManifestForEntry(entry, name);
  if (!found.value) {
    return unresolvedProvider({ workspaceId, name, requiredRange, resolvedFrom: toolchainPath(root, resolvedFrom), message: found.error });
  }
  const manifest = found.value;
  const manifestPath = found.manifest;
  const version = typeof manifest.version === "string" && semver.valid(manifest.version) ? manifest.version : null;
  const binaryPath = packageBinary({ ...manifest, __filename: manifestPath }, binaryName);
  const missingBinary = binaryName && (!binaryPath || !fs.existsSync(binaryPath));
  if (!version || !fs.existsSync(entry) || missingBinary) {
    const missing = !version ? "Resolved package manifest has no valid version." :
      missingBinary ? `Resolved ${name} package has no ${binaryName} executable.` : "Resolved package entry is unavailable.";
    return { workspaceId, name, version: version ?? manifest.version ?? null, status: "unavailable",
      manifest: toolchainPath(root, manifestPath), contentFingerprint: null, requiredRange: requiredRange ?? null, compatible: null,
      resolvedFrom: toolchainPath(root, resolvedFrom), error: missing };
  }
  let contentFingerprint = null;
  let readError = null;
  let runtimeDependencies: ReturnType<typeof runtimeDependencyIdentity> = { coverage: "declared-package-dependency-graph", packages: [], errors: [],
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
  return { workspaceId, name, version, status: readError ? "unavailable" : "available",
    manifest: toolchainPath(root, manifestPath), contentFingerprint, requiredRange: requiredRange ?? null, compatible,
    resolvedFrom: toolchainPath(root, resolvedFrom), runtimeDependencies, ...(readError ? { error: readError } : {}) };
}

function rangeFor(packageJson: Manifest | null, name: string) {
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const) {
    if (typeof packageJson?.[field]?.[name] === "string") return packageJson[field][name];
  }
  return null;
}
