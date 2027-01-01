import fs from "node:fs";
import path from "node:path";

import { isTechnicalSelectionBoundary } from "#src/features/repository/domain/path-selection.js";
import type { RepositorySelection } from "#src/features/repository/domain/path-selection.types.js";
import type { Manifest } from "#src/features/repository/infrastructure/observation/package-inventory.types.js";
import { observeRepositorySelection } from "#src/features/repository/infrastructure/observation/path-selection.js";

interface PackageDirectory { root: string; relative: string; manifestPath: string }

const SKIP_DIRECTORIES = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".git",
  ".monoatlas",
]);

const comparePaths = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

/**
 * Inventory directories and package manifests under a repository-relative scope.
 * Workspace membership and package-policy scope are selected by callers from
 * this inventory; discovering a manifest alone does not make it a workspace.

 */
export function scanPackageInventoryWith(filesystem: typeof fs, repositoryRoot: string, { scope = ".", visiblePath, selection, required = false }: { scope?: string; visiblePath?: (path: string) => boolean; selection?: RepositorySelection; required?: boolean } = {}): { directories: string[]; packages: PackageDirectory[]; } {
  const root = path.resolve(repositoryRoot);
  const selected = selection ?? (filesystem === fs && !required ? observeRepositorySelection(root) : undefined);
  const scopeRoot = path.resolve(root, scope);
  const scopeRelative = path.relative(root, scopeRoot);
  if (
    scopeRelative === ".." ||
    scopeRelative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(scopeRelative)
  ) {
    throw new TypeError(`Package inventory scope must be inside the repository: ${scope}`);
  }
  const relativeScope = scopeRelative.split(path.sep).join("/");
  if (relativeScope && isTechnicalSelectionBoundary(relativeScope)) return { directories: [], packages: [] };
  if (relativeScope && visiblePath && !visiblePath(relativeScope)) return { directories: [], packages: [] };

  try {
    let current = root;
    for (const part of ["", ...scopeRelative.split(path.sep).filter(Boolean)]) {
      current = path.join(current, part);
      const stat = filesystem.lstatSync(current);
      if (stat.isSymbolicLink()) throw new TypeError(`Package inventory scope contains a symbolic link: ${current}`);
      if (!stat.isDirectory()) throw new TypeError(`Package inventory scope is not a directory: ${current}`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { directories: [], packages: [] };
    throw error;
  }

  const directories: string[] = [];
  const packages: PackageDirectory[] = [];
  const collectManifest = (directory: string, relative: string, outputRestricted: boolean, unrestricted: boolean) => {
    const manifestPath = path.join(directory, "package.json");
    const relativeManifest = path.posix.join(relative, "package.json");
    const manifestDecision = selected?.classify(relativeManifest, { required: required && relative === (relativeScope || ".") });
    if ((!visiblePath || visiblePath(relativeManifest)) && (!manifestDecision || manifestDecision.visible) &&
        (!outputRestricted || unrestricted || !!manifestDecision?.tracked || manifestDecision?.reason === "reincluded")) {
      try {
        const stat = filesystem.lstatSync(manifestPath);
        if (stat.isSymbolicLink()) throw new TypeError(`Package manifest is a symbolic link: ${manifestPath}`);
        if (!stat.isFile()) {
          throw new TypeError(`Package manifest is not a file: ${manifestPath}`);
        }
        packages.push({ root: directory, relative, manifestPath });
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
      }
    }

  };
  const visit = (directory: string, outputRestricted = false) => {
    const relative = path.relative(root, directory).replaceAll(path.sep, "/") || ".";
    if (relative !== "." && visiblePath && !visiblePath(relative)) return;
    const directoryDecision = selected?.classify(relative, { directory: true, required: required && relative === (relativeScope || ".") });
    if (directoryDecision && !directoryDecision.visible && !selected?.mayTraverse(relative)) return;
    const unrestricted = directoryDecision?.reason === "reincluded" || (required && relative === (relativeScope || "."));
    if (outputRestricted && directoryDecision && !unrestricted && !directoryDecision.tracked && !directoryDecision.reincludedBelow) return;
    if (!directoryDecision || directoryDecision.visible) directories.push(relative);

    collectManifest(directory, relative, outputRestricted, unrestricted);

    const entries = filesystem.readdirSync(directory, { withFileTypes: true });
    entries.sort((left, right) => comparePaths(left.name, right.name));
    for (const entry of entries) {
      const decision = entry.isDirectory() ? selected?.classify(path.posix.join(relative, entry.name), { directory: true }) : undefined;
      if (entry.isDirectory() && !entry.name.startsWith(".") &&
          (!SKIP_DIRECTORIES.has(entry.name) || (entry.name !== "node_modules" && (decision?.tracked || decision?.reason === "reincluded" || decision?.reincludedBelow)))) {
        visit(path.join(directory, entry.name), !!selected && !unrestricted && (outputRestricted || SKIP_DIRECTORIES.has(entry.name)));
      }
      // Symlinked directories are intentionally not traversed: they can point
      // outside the selected scope or create cycles. Package-manager links are
      // under node_modules, which is excluded above.
    }
  };

  visit(scopeRoot);
  packages.sort((left, right) => comparePaths(left.relative, right.relative));
  return { directories, packages };
}

export const scanPackageInventory = scanPackageInventoryWith.bind(undefined, fs);

/** Read and validate a manifest discovered by scanPackageInventory. */
export function readPackageManifestWith(filesystem: typeof fs, packageEntry: Pick<PackageDirectory, "relative" | "manifestPath">, { requireName = false } = {}): Manifest {
  const label = `${packageEntry.relative}/package.json`;
  let manifest;
  try {
    manifest = JSON.parse(filesystem.readFileSync(packageEntry.manifestPath, "utf8")) as Manifest;
  } catch (error) {
    throw new Error(`Invalid package manifest at "${label}": ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new TypeError(`Invalid package manifest at "${label}": expected a JSON object`);
  }
  if (requireName) {
    const name = manifest.name;
    if (
      typeof name !== "string" ||
      !/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name)
    ) {
      throw new TypeError(`Invalid package manifest at "${label}": name must be a valid package name`);
    }
  }
  return manifest;
}

export const readPackageManifest = readPackageManifestWith.bind(undefined, fs);
