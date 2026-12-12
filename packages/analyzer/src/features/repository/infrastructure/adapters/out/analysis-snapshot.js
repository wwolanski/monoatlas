import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { matchesPathGlob } from "#src/features/architecture/domain/path-glob.js";
import { computeAnalyzerSourceFingerprint } from "#src/features/repository/infrastructure/adapters/out/analyzer-runtime.js";

export const cacheDigest = (value) => createHash("sha256").update(value).digest("hex");
const volatileInstallDirectories = new Set([".cache", ".vite", ".vite-temp"]);
const inside = (root, file) => file === root || file.startsWith(root + path.sep);

// All paths affect glob and import resolution. Only source and configuration
// bytes feed the index. Explicit imports with other extensions are probed below.
const indexFile = /\.(?:[cm]?[jt]sx?|jsonc?|ya?ml|py|cs)$/i;

function hashFile(hash, filename, buffer) {
  const descriptor = fs.openSync(filename, "r");
  try {
    let remaining = fs.fstatSync(descriptor).size;
    hash.update(String(remaining)).update("\0");
    while (remaining > 0) {
      const length = fs.readSync(descriptor, buffer, 0, Math.min(remaining, buffer.length));
      if (!length) throw new Error("File changed while hashing");
      hash.update(buffer.subarray(0, length));
      remaining -= length;
    }
  } finally { fs.closeSync(descriptor); }
}

/**
 * Include generated declarations, untracked paths, empty directories, lockfiles
 * and ignored sources. Only analysis needs the bytes of the whole installation.
 * Context validates the resolver's actual positive and negative probes instead.
 */
export function analysisSnapshot({ root, config, providers }) {
  const physical = fs.realpathSync(root);
  const namespace = cacheDigest(JSON.stringify([1, root, physical, process.versions.node,
    process.platform, process.arch, computeAnalyzerSourceFingerprint()]));
  const sources = createHash("sha256").update(namespace).update(JSON.stringify(config.model.fingerprint ?? config));
  const layout = sources.copy();
  const excluded = path.join(physical, ".monoatlas", ".cache");
  const ignored = config.tooling?.ignores ?? [];
  const manifests = new Set(Object.values(config.workspaces ?? {}).flatMap(({ manifest }) =>
    manifest ? [path.resolve(physical, manifest)] : []));
  const assets = createHash("sha256");
  const dependencies = createHash("sha256");
  const visited = new Set();
  const buffer = Buffer.allocUnsafe(256 * 1024);
  function visit(directory, installed, linkedPackage = false) {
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
      const hash = dependency ? dependencies : sources;
      if (!dependency) layout.update(filename).update(entry.isDirectory() ? "/\0" : "\0");
      hash.update(filename).update("\0");
      if (entry.isDirectory()) {
        hash.update("directory\0");
        visit(filename, dependency);
      } else if (entry.isFile()) {
        hash.update("file\0");
        if (dependency || indexFile.test(entry.name) || manifests.has(filename)) {
          hashFile(hash, filename, buffer);
          if (!dependency && entry.name === "package.json") hashFile(layout, filename, buffer);
        } else if (providers) {
          assets.update(filename).update("\0");
          hashFile(assets, filename, buffer);
        }
      } else if (entry.isSymbolicLink()) {
        hash.update("symlink\0").update(fs.readlinkSync(filename)).update("\0");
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
  const inventorySnapshot = sources.digest("hex");
  const snapshot = providers ? assets.update(inventorySnapshot).digest("hex") : inventorySnapshot;
  return { namespace, layout: layout.digest("hex"), inventorySnapshot, snapshot, installation: dependencies.digest("hex") };
}

function probe(filename, exists = fs.statSync(filename, { throwIfNoEntry: false })?.isFile() ?? false) {
  if (!exists) return null;
  const target = fs.realpathSync(filename);
  return JSON.stringify([target, path.basename(filename) === "package.json" ? cacheDigest(fs.readFileSync(filename)) : null]);
}

export function resolutionObservations(root) {
  const files = new Map();
  let complete = true;
  return {
    files,
    observeScript(filename, fingerprint) {
      if (!indexFile.test(filename)) files.set(filename, { fingerprint });
    },
    observeFile(filename, exists) {
      if (inside(root, filename) && !filename.includes(`${path.sep}node_modules${path.sep}`)) return;
      try { files.set(filename, probe(filename, exists)); }
      catch { complete = false; }
    },
    current(entries = files) {
      if (!complete) return false;
      for (const [filename, identity] of entries) {
        if (identity?.fingerprint) {
          if (cacheDigest(fs.readFileSync(filename, "utf8")) !== identity.fingerprint) return false;
        } else if (probe(filename) !== identity) return false;
      }
      // Derived entries need the same probes even when all resolutions
      // came from a previously validated map.
      if (entries !== files) for (const [filename, identity] of entries) files.set(filename, identity);
      return true;
    },
  };
}
