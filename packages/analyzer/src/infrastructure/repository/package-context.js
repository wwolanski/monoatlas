import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";
import fs from "node:fs";
import path from "node:path";

import { normalizePackagePolicy, resolvePackageLayers } from "#src/domain/configuration/package-policy.js";
import { readPackageManifest, scanPackageInventory } from "#src/infrastructure/repository/package-inventory.js";

const INVENTORY_CACHE_LIMIT = 64;

function inside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function packageInventory(settings = {}, cwd = process.cwd()) {
  const resolverContext = settings.resolverContext ?? createResolverContext();
  const inventoryCache = resolverContext.cache("package-inventory", () => new Map());
  const repositoryRoot = path.resolve(settings.root ?? cwd);
  const packagesPath = settings.paths?.packages;
  if (!packagesPath || settings.packagePolicy?.enabled === false) return [];
  const policy = normalizePackagePolicy(settings.packagePolicy, packagesPath);
  const cacheKey = JSON.stringify([repositoryRoot, packagesPath, policy]);
  if (inventoryCache.has(cacheKey)) return inventoryCache.get(cacheKey);
  const inventory = scanPackageInventory(repositoryRoot, { scope: packagesPath });
  const packageNames = new Map();
  const result = inventory.packages.map((entry) => {
    const manifest = readPackageManifest(entry, { requireName: true });
    const name = manifest.name;
    const previous = packageNames.get(name);
    if (previous) {
      throw new Error(
        `Duplicate package name "${name}" under paths.packages: "${previous}" and "${entry.relative}".`,
      );
    }
    packageNames.set(name, entry.relative);
    const packagePolicy = policy.packages[entry.relative] ?? {
      enabled: true,
      layout: policy.defaultLayout,
      enforcePublicImports: true,
      typeLocality: policy.typeLocality,
      sourceEntrypoints: [],
      allowedDependencies: null,
      layers: {},
    };
    return {
      ...entry,
      manifest,
      name,
      policy: {
        ...packagePolicy,
        resolvedLayers: resolvePackageLayers(packagePolicy.layers),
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
  const paths = packageEntry.policy.resolvedLayers;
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
