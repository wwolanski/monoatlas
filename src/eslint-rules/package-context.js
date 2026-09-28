import fs from "node:fs";
import path from "node:path";

import { normalizePackagePolicy } from "#src/config/package-policy.js";

const DEFAULT_LAYERS = Object.freeze({
  domain: "src/domain",
  application: "src/application",
  infrastructure: "src/infrastructure",
  ui: "src/ui",
  composition: "src/composition",
});
const SKIP_DIRECTORIES = new Set(["node_modules", "dist", "coverage", ".git", ".repoatlas"]);
const inventoryCache = new Map();
const INVENTORY_CACHE_LIMIT = 64;

function inside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function readPackage(manifestPath) {
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (!manifest || typeof manifest !== "object" || typeof manifest.name !== "string") return null;
    return { root: path.dirname(manifestPath), manifest, name: manifest.name };
  } catch {
    return null;
  }
}

function collectPackages(directory, result) {
  if (!fs.existsSync(directory)) return;
  const manifestPath = path.join(directory, "package.json");
  if (fs.existsSync(manifestPath)) {
    const found = readPackage(manifestPath);
    if (found) result.push(found);
  }
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.name.startsWith(".") && !SKIP_DIRECTORIES.has(entry.name)) {
      collectPackages(path.join(directory, entry.name), result);
    }
  }
}

export function packageInventory(settings = {}, cwd = process.cwd()) {
  const repositoryRoot = path.resolve(settings.root ?? cwd);
  const packagesPath = settings.paths?.packages;
  if (!packagesPath || settings.packagePolicy?.enabled === false) return [];
  const policy = normalizePackagePolicy(settings.packagePolicy, packagesPath);
  const cacheKey = JSON.stringify([repositoryRoot, packagesPath, settings.resolverCacheKey, policy]);
  if (inventoryCache.has(cacheKey)) return inventoryCache.get(cacheKey);
  const root = path.resolve(repositoryRoot, packagesPath);
  const packages = [];
  collectPackages(root, packages);
  const result = packages.map((entry) => {
    const relative = path.relative(repositoryRoot, entry.root).replaceAll(path.sep, "/");
    return {
      ...entry,
      relative,
      policy: policy.packages[relative] ?? {
        enabled: true,
        layout: policy.defaultLayout,
        enforcePublicImports: true,
        typeLocality: policy.typeLocality,
        sourceEntrypoints: [],
        allowedDependencies: null,
        layers: {},
      },
    };
  });
  inventoryCache.set(cacheKey, result);
  if (inventoryCache.size > INVENTORY_CACHE_LIMIT) {
    inventoryCache.delete(inventoryCache.keys().next().value);
  }
  return result;
}

export function packageForFile(filename, settings, cwd = process.cwd()) {
  if (!filename || filename === "<input>" || filename === "<text>") return null;
  const absolute = path.resolve(cwd, filename);
  return packageInventory(settings, cwd)
    .filter((entry) => inside(entry.root, absolute))
    .sort((left, right) => right.root.length - left.root.length)[0] ?? null;
}

export function packageForSpecifier(specifier, settings, cwd = process.cwd()) {
  if (typeof specifier !== "string") return null;
  return packageInventory(settings, cwd).find(
    (entry) => specifier === entry.name || specifier.startsWith(`${entry.name}/`),
  ) ?? null;
}

export function packageExportAllows(packageEntry, specifier) {
  const subpath = specifier === packageEntry.name
    ? "."
    : `./${specifier.slice(packageEntry.name.length + 1)}`;
  const exports = packageEntry.manifest.exports;
  if (exports === undefined) {
    return subpath === "." && ["main", "module", "types", "typings"].some(
      (key) => typeof packageEntry.manifest[key] === "string",
    );
  }
  if (subpath === "." && (typeof exports === "string" || Array.isArray(exports))) return true;
  if (!exports || typeof exports !== "object") return false;
  const keys = Object.keys(exports);
  if (!keys.some((key) => key.startsWith("."))) return subpath === ".";
  if (Object.hasOwn(exports, subpath)) return exports[subpath] !== null;
  return keys.some((key) => {
    if (!key.includes("*") || exports[key] === null) return false;
    const expression = new RegExp(`^${key.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+")}$`);
    return expression.test(subpath);
  });
}

export function packageLayerForFile(filename, packageEntry) {
  if (!packageEntry?.policy.enabled) return null;
  const paths = { ...DEFAULT_LAYERS, ...packageEntry.policy.layers };
  const mode = packageEntry.policy.layout;
  if (mode === "flat") return null;
  if (mode === "auto") {
    const present = Object.values(paths).filter((relative) =>
      fs.existsSync(path.resolve(packageEntry.root, relative)),
    );
    if (present.length < 2) return null;
  }
  const absolute = path.resolve(filename);
  return Object.entries(paths).find(([, relative]) =>
    inside(path.resolve(packageEntry.root, relative), absolute),
  )?.[0] ?? null;
}
