import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import type { RepositorySelection } from "#src/features/repository/domain/path-selection.types.js";
import { computeAnalyzerSourceFingerprint } from "#src/features/repository/infrastructure/observation/analyzer-runtime.js";
import { observeRepositorySelection } from "#src/features/repository/infrastructure/observation/path-selection.js";

import type { Hash } from "node:crypto";

interface SnapshotConfig {
  model: { fingerprint?: string };
  tooling?: { ignores?: readonly string[]; respectGitignore?: boolean };
  workspaces?: Record<string, {manifest: string | null}>;
}

export function cacheDigestWith(hash: typeof createHash, value: string | Uint8Array): string {
  return hash("sha256").update(value).digest("hex");
}

export const cacheDigest = cacheDigestWith.bind(undefined, createHash);
const volatileInstallDirectories = new Set([".cache", ".vite", ".vite-temp"]);
const inside = (root: string, file: string) => file === root || file.startsWith(root + path.sep);

// All paths affect glob and import resolution. Only source and configuration
// bytes feed the index. Explicit imports with other extensions are probed below.
const indexFile = /\.(?:[cm]?[jt]sx?|jsonc?|ya?ml|py|cs)$/i;

function hashFile(hash: Hash, filename: string, buffer: Buffer) {
  const descriptor = fs.openSync(filename, "r");
  try {
    let remaining = fs.fstatSync(descriptor).size;
    hash.update(String(remaining)).update("\0");
    while (remaining > 0) {
      const length = fs.readSync(descriptor, buffer, 0, Math.min(remaining, buffer.length), null);
      if (!length) throw new Error("File changed while hashing");
      hash.update(buffer.subarray(0, length));
      remaining -= length;
    }
  } finally { fs.closeSync(descriptor); }
}

// Share length-prefixed content hashes across snapshot and workspace scans.
// Re-stat every path. Avoid coarse timestamps and files still within a recent
// filesystem clock tick, even if an editor restored the original mtime.
export function fileContentDigest(filename: string, buffer: Buffer, memo?: Map<string, string>): string {
  const stat = process.platform === "linux" && memo ? fs.statSync(filename, { bigint: true }) : undefined;
  const stamp = stat && stat.isFile() && stat.ctimeNs % 1000000n !== 0n &&
    stat.ctimeNs < BigInt(Date.now() - 1000) * 1000000n
    ? JSON.stringify([filename, String(stat.dev), String(stat.ino), String(stat.size), String(stat.mtimeNs), String(stat.ctimeNs)]) : null;
  let digest = stamp ? memo?.get(stamp) : undefined;
  if (!digest) {
    const content = createHash("sha256");
    hashFile(content, filename, buffer);
    digest = content.digest("hex");
    if (stamp) memo?.set(stamp, digest);
  }
  return digest;
}

/**
 * Include generated declarations, untracked paths, empty directories, lockfiles
 * and ignored sources. Only analysis needs the bytes of the whole installation.
 * Context validates the resolver's actual positive and negative probes instead.
 */
export function analysisSnapshot({ root, config, providers, memo, selection = observeRepositorySelection(root, { respectGitignore: config.tooling?.respectGitignore }) }: {
  root: string; config: SnapshotConfig; providers?: boolean; memo?: Map<string, string>; selection?: RepositorySelection;
}): {
  namespace: string; layout: string; inventorySnapshot: string; snapshot: string; installation: string;
  common: string; modules: Map<string, string>; selection: RepositorySelection;
  observedDigest(files: readonly string[]): string | undefined;
} {
  const physical = fs.realpathSync(root);
  const namespace = cacheDigest(JSON.stringify([2, root, physical, process.versions.node,
    process.platform, process.arch, computeAnalyzerSourceFingerprint()]));
  const sources = createHash("sha256").update(namespace).update(JSON.stringify(config.model.fingerprint ?? config))
    .update("\0selection\0").update(selection.digest).update("\0membership\0").update(selection.summary.membershipDigest);
  const layout = sources.copy();
  const common = sources.copy();
  const modules = new Map<string, string>();
  const contents = new Map<string, string>();
  const excluded = path.join(physical, ".monoatlas", ".cache");
  const ignored = config.tooling?.ignores ?? [];
  const manifests = new Set(Object.values(config.workspaces ?? {}).flatMap(({ manifest }) =>
    manifest ? [path.resolve(physical, manifest)] : []));
  const assets = createHash("sha256");
  const dependencies = createHash("sha256");
  const visited = new Set<string>();
  const buffer = Buffer.allocUnsafe(256 * 1024);
  function visitFile(filename: string, name: string, dependency: boolean) {
    const indexed = !dependency && (indexFile.test(name) || manifests.has(filename));
    if (!providers && !indexed) return;
    const digest = fileContentDigest(filename, buffer, memo);
    if (providers) contents.set(filename, digest);
    if (dependency) dependencies.update(digest);
    else if (!indexed) assets.update(filename).update("\0").update(digest);
    else {
      sources.update(digest);
      if (/\.[cm]?[jt]sx?$/i.test(name) && !/\.d\.[cm]?ts$/i.test(name)) {
        modules.set(path.relative(physical, filename).split(path.sep).join("/"), digest);
      } else common.update(filename).update("\0").update(digest);
      if (name === "package.json") hashFile(layout, filename, buffer);
    }
  }
  function visit(directory: string, installed: boolean, linkedPackage = false) {
    if (visited.has(directory)) return;
    visited.add(directory);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      if (entry.name === ".git" || entry.name === ".codegraph") continue;
      // Browser tests continuously publish traces and screenshots. Exclude
      // their output only for linked packages and explicitly ignored trees.
      if (entry.isDirectory() && ["test-results", "playwright-report"].includes(entry.name) &&
        (linkedPackage || (!installed && config.tooling?.ignores?.includes(`**/${entry.name}/**`)))) continue;
      const filename = path.join(directory, entry.name);
      if (filename === excluded) continue;
      if (!installed && entry.isDirectory() && (entry.name === ".cache" || entry.name.startsWith(".venv"))) {
        const relative = path.relative(physical, filename).split(path.sep).join("/");
        if (ignored.some((pattern) => matchesPathGlob(`${relative}/__monoatlas_ignore_probe__`, pattern))) continue;
      }
      const dependency = installed || entry.name === "node_modules";
      if (dependency && (!providers || volatileInstallDirectories.has(entry.name))) continue;
      // Vitest 5 publishes transformed modules while other workers inspect the same installation.
      if (installed && entry.name === ".vitest-cache" && entry.isDirectory() && path.basename(directory) === "node_modules") continue;
      const hash = dependency ? dependencies : sources;
      if (!dependency) layout.update(filename).update(entry.isDirectory() ? "/\0" : "\0");
      hash.update(filename).update("\0");
      if (entry.isDirectory()) {
        hash.update("directory\0");
        visit(filename, dependency);
      } else if (entry.isFile()) {
        hash.update("file\0");
        visitFile(filename, entry.name, dependency);
      } else if (entry.isSymbolicLink()) {
        hash.update("symlink\0").update(fs.readlinkSync(filename)).update("\0");
        if (!dependency && !selection.classify(path.relative(physical, filename).split(path.sep).join("/")).visible) continue;
        if (!fs.statSync(filename, { throwIfNoEntry: false })) continue;
        const target = fs.realpathSync(filename);
        hash.update("link\0").update(target).update("\0");
        if (!dependency) layout.update(target).update("\0");
        if (inside(physical, target)) continue;
        // Never follow arbitrary source trees outside the checkout.
        if (!dependency) throw new Error("External source symlink");
        if (fs.statSync(target).isFile()) hashFile(hash, target, buffer);
        else if (fs.existsSync(path.join(target, "package.json")) || entry.name === "node_modules") visit(target, true, entry.name !== "node_modules");
        else throw new Error("Unobserved installation link");
      }
    }
  }
  visit(physical, false);
  // Package contracts also read emitted declarations and installed files.
  // Resolve workspace links to the very bytes captured by this snapshot.
  function observedDigest(files: readonly string[]) {
    const hash = createHash("sha256");
    try {
      for (const file of files) {
        const target = fs.realpathSync(path.resolve(physical, file));
        const digest = contents.get(target);
        if (!digest) return undefined;
        hash.update(target).update("\0").update(digest);
      }
      return hash.digest("hex");
    } catch { return undefined; }
  }
  const inventorySnapshot = sources.digest("hex");
  common.update(assets.copy().digest());
  const snapshot = providers ? assets.update(inventorySnapshot).digest("hex") : inventorySnapshot;
  return { namespace, layout: layout.digest("hex"), inventorySnapshot, snapshot, installation: dependencies.digest("hex"),
    common: common.digest("hex"), modules, selection, observedDigest };
}

function probe(filename: string, exists = fs.statSync(filename, { throwIfNoEntry: false })?.isFile() ?? false) {
  if (!exists) return null;
  const target = fs.realpathSync(filename);
  return JSON.stringify([target, path.basename(filename) === "package.json" ? cacheDigest(fs.readFileSync(filename)) : null]);
}

interface ResolutionObservations {
  files: Map<string, string | { fingerprint: string; identity?: string | null } | null>;
  observeScript(this: void, filename: string, fingerprint: string): void;
  observeFile(this: void, filename: string, exists: boolean): void;
  current(entries?: ResolutionObservations["files"]): boolean;
}

export function resolutionObservations(): ResolutionObservations {
  const files: ResolutionObservations["files"] = new Map();
  let complete = true;
  return {
    files,
    observeScript(this: void, filename: string, fingerprint: string) {
      const previous = files.get(filename);
      files.set(filename, { fingerprint, identity: typeof previous === "object" && previous !== null ? previous.identity : previous });
    },
    observeFile(this: void, filename: string, exists: boolean) {
      try {
        const identity = probe(filename, exists);
        const previous = files.get(filename);
        files.set(filename, typeof previous === "object" && previous !== null ? { ...previous, identity } : identity);
      }
      catch { complete = false; }
    },
    current(entries = files) {
      if (!complete) throw new Error("Resolution observations could not be verified.");
      for (const [filename, identity] of entries) {
        if (typeof identity === "object" && identity?.fingerprint) {
          if (cacheDigest(fs.readFileSync(filename, "utf8")) !== identity.fingerprint) return false;
          if (identity.identity !== undefined && probe(filename) !== identity.identity) return false;
        } else if (probe(filename) !== identity) return false;
      }
      // Derived entries need the same probes even when all resolutions
      // came from a previously validated map.
      if (entries !== files) for (const [filename, identity] of entries) {
        const previous = files.get(filename);
        // A reused path lookup must not overwrite this run's script observation.
        if (previous && typeof previous === "object" && (identity === null || typeof identity === "string")) {
          files.set(filename, { ...previous, identity });
        } else files.set(filename, identity);
      }
      return true;
    },
  };
}
