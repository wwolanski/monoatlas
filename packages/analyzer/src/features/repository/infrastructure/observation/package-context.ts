import fs from "node:fs";
import path from "node:path";

import type { RepositoryPackage } from "#src/features/architecture/index.js";
import { isPackageFeatureName, matchPackageLayer } from "#src/features/architecture/index.js";
import { normalizePackagePolicy, resolvePackageLayers } from "#src/features/configuration/index.js";
import type { ResolverContext } from "#src/features/repository/application/ports/in/module-resolution-settings-port.js";
import type { Manifest } from "#src/features/repository/infrastructure/observation/package-inventory.js";
import { readPackageManifest, scanPackageInventory } from "#src/features/repository/infrastructure/observation/package-inventory.js";
import { createResolverContext } from "#src/features/repository/infrastructure/observation/resolver-context.js";

interface PackageSettings {
  root?: string;
  paths?: {packages?: string | null};
  packagePolicy?: { enabled?: boolean; defaultLayout?: string; typeLocality?: boolean; packages?: Record<string, object> };
  resolverContext?: ResolverContext;
  declaredPackageInventory?: readonly {root: string; policy: RepositoryPackage["policy"]}[];
}
interface PackageEntry {
  name: string; root: string; relative: string; manifest: Manifest; manifestPath: string;
  policy: ReturnType<typeof normalizePackagePolicy>["packages"][string] & {resolvedLayers: ReturnType<typeof resolvePackageLayers>};
}

const INVENTORY_CACHE_LIMIT = 64;

function inside(parent: string, candidate: string) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

export function activePackageLayers(packageEntry: PackageEntry): [string, string][] {
  if (!packageEntry?.policy.enabled || packageEntry.policy.layout === "flat") return [];
  const layers = Object.entries(packageEntry.policy.resolvedLayers);
  if (packageEntry.policy.layout === "auto" &&
      layers.filter(([, relative]) => fs.existsSync(path.resolve(packageEntry.root, relative))).length < 2) {
    return [];
  }
  return layers;
}

function packageInventory(settings: PackageSettings = {}, cwd = process.cwd()) {
  const resolverContext = settings.resolverContext ?? createResolverContext();
  const inventoryCache = resolverContext.cache("package-inventory", () => new Map<string, PackageEntry[]>());
  const repositoryRoot = path.resolve(settings.root ?? cwd);
  const packagesPath = settings.paths?.packages;
  if (!packagesPath || settings.packagePolicy?.enabled === false) return [];
  const policy = normalizePackagePolicy(settings.packagePolicy, packagesPath);
  const declarations = settings.declaredPackageInventory ?? null;
  const cacheKey = JSON.stringify([repositoryRoot, packagesPath, policy, declarations]);
  if (inventoryCache.has(cacheKey)) return inventoryCache.get(cacheKey)!;
  const declarationsByRoot = new Map((declarations ?? []).map(({ root, policy: declaredPolicy }) => [root, declaredPolicy]));
  const inventory = declarations
    ? { packages: declarations.flatMap(({ root }) => {
      const declared = scanPackageInventory(repositoryRoot, { scope: root }).packages.find((entry) => entry.relative === root);
      return declared ? [declared] : [];
    }) }
    : scanPackageInventory(repositoryRoot, { scope: packagesPath });
  const packageNames = new Map<string, string>();
  const result = inventory.packages.map((entry) => {
    const manifest = readPackageManifest(entry, { requireName: true });
    const name = manifest.name!;
    const previous = packageNames.get(name);
    if (previous) {
      throw new Error(
        `Duplicate package name "${name}" under paths.packages: "${previous}" and "${entry.relative}".`,
      );
    }
    packageNames.set(name, entry.relative);
    const declaredPolicy = declarationsByRoot.get(entry.relative);
    const scopedPolicy = declaredPolicy
      ? normalizePackagePolicy({ enabled: true,
        typeLocality: declaredPolicy.typeLocality, packages: { [entry.relative]: declaredPolicy } }, entry.relative).packages[entry.relative]
      : null;
    const packagePolicy = scopedPolicy ?? policy.packages[entry.relative] ?? {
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
    inventoryCache.delete(inventoryCache.keys().next().value!);
  }
  return result;
}

export function packageForFile(filename: string, settings: PackageSettings, cwd = process.cwd()): PackageEntry | null {
  if (!filename || filename === "<input>" || filename === "<text>") return null;
  const absolute = path.resolve(cwd, filename);
  return owningPackage(packageInventory(settings, cwd), absolute);
}

function owningPackage(inventory: PackageEntry[], absolute: string) {
  return inventory.filter((entry) => inside(entry.root, absolute))
    .sort((left, right) => right.root.length - left.root.length)[0] ?? null;
}

function repositoryRelativePath(filename: string, settings: PackageSettings, cwd: string) {
  return path.relative(path.resolve(settings.root ?? cwd), path.resolve(filename))
    .split(path.sep)
    .join("/");
}

function roleContext(packageEntry: PackageEntry, role: string, layerRoot: string, filename: string, settings: PackageSettings, cwd: string, inventory: PackageEntry[]) {
  const excludedPaths = inventory
    .filter((entry) => entry.root !== packageEntry.root && inside(layerRoot, entry.root))
    .map((entry) => entry.relative)
    .sort();
  return {
    owner: packageEntry.name,
    packagePath: packageEntry.relative,
    path: repositoryRelativePath(filename, settings, cwd),
    role,
    layout: packageEntry.policy.layout,
    excludedPaths,
  };
}

/** Resolve a configured layer role for one file in an enabled layered package. */
export function packageRoleContext(filename: string, settings: PackageSettings = {}, cwd = process.cwd()): ReturnType<typeof roleContext> | null {
  const packageEntry = packageForFile(filename, settings, cwd);
  if (!packageEntry?.policy.enabled) return null;
  const absolute = path.resolve(cwd, filename);
  const layer = layerForFile(absolute, packageEntry);
  if (!layer) return null;
  return roleContext(packageEntry, layer.role, path.resolve(packageEntry.root, layer.directory), absolute,
    settings, cwd, packageInventory(settings, cwd));
}

function layerRoots(root: string, template: string) {
  if (!template.includes("{feature}")) return [path.resolve(root, template)];
  const parent = path.resolve(root, template.split("/{feature}/")[0]);
  if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) return [];
  return fs.readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isPackageFeatureName(entry.name))
    .map(({ name }) => path.resolve(root, template.replace("{feature}", () => name)))
    .sort();
}

/** Enumerate configured layer roots for enabled layered and active auto packages. */
export function packageRoleContexts(settings: PackageSettings = {}, cwd = process.cwd()): ReturnType<typeof roleContext>[] {
  const contexts = [];
  const inventory = packageInventory(settings, cwd);
  for (const packageEntry of inventory) {
    for (const [role, relative] of activePackageLayers(packageEntry)) {
      for (const layerRoot of layerRoots(packageEntry.root, relative)) {
        if (!fs.existsSync(layerRoot) || !fs.statSync(layerRoot).isDirectory()) continue;
        if (owningPackage(inventory, layerRoot) !== packageEntry) continue;
        contexts.push(roleContext(packageEntry, role, layerRoot, layerRoot, settings, cwd, inventory));
      }
    }
  }
  return contexts;
}

export function packageForSpecifier(specifier: string, settings: PackageSettings, cwd = process.cwd()): PackageEntry | null {
  if (typeof specifier !== "string") return null;
  return packageInventory(settings, cwd).find(
    (entry) => specifier === entry.name || specifier.startsWith(`${entry.name}/`),
  ) ?? null;
}

export function packageExportAllows(packageEntry: Pick<PackageEntry, "name" | "manifest">, specifier: string): boolean {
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
  if (!exports || typeof exports !== "object" || Array.isArray(exports)) return false;
  const keys = Object.keys(exports);
  if (!keys.some((key) => key.startsWith("."))) return subpath === ".";
  if (Object.hasOwn(exports, subpath)) return exports[subpath] !== null;
  return keys.some((key) => {
    if (!key.includes("*") || exports[key] === null) return false;
    const expression = new RegExp(`^${key.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+")}$`);
    return expression.test(subpath);
  });
}

function layerForFile(filename: string, packageEntry: PackageEntry) {
  const layers = activePackageLayers(packageEntry);
  if (!layers.length) return null;
  const relative = path.relative(packageEntry.root, filename).split(path.sep).join("/");
  return matchPackageLayer(layers, relative, (directory) => inside(path.resolve(packageEntry.root, directory), filename));
}

export function packageLayerForFile(filename: string, packageEntry: PackageEntry): string | null {
  return layerForFile(filename, packageEntry)?.role ?? null;
}
