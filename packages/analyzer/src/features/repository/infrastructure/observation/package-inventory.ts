import fs from "node:fs";
import path from "node:path";

interface PackageDirectory { root: string; relative: string; manifestPath: string }
export interface Manifest extends Record<string, unknown> {
  name?: string;
  version?: string;
  packageManager?: string;
  workspaces?: string[] | { packages?: string[] };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  type?: string;
  main?: string;
  types?: string;
  typings?: string;
  module?: string;
  exports?: string | Record<string, unknown> | unknown[] | null;
  imports?: Record<string, unknown>;
  bin?: Record<string, string> | string;
}


const SKIP_DIRECTORIES = new Set([
  "node_modules",
  "dist",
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
export function scanPackageInventory(repositoryRoot: string, { scope = ".", visiblePath }: { scope?: string; visiblePath?: (path: string) => boolean } = {}): { directories: string[]; packages: PackageDirectory[]; } {
  const root = path.resolve(repositoryRoot);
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
  if (relativeScope && visiblePath && !visiblePath(relativeScope)) return { directories: [], packages: [] };

  try {
    let current = root;
    for (const part of ["", ...scopeRelative.split(path.sep).filter(Boolean)]) {
      current = path.join(current, part);
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) throw new TypeError(`Package inventory scope contains a symbolic link: ${current}`);
      if (!stat.isDirectory()) throw new TypeError(`Package inventory scope is not a directory: ${current}`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { directories: [], packages: [] };
    throw error;
  }

  const directories: string[] = [];
  const packages: PackageDirectory[] = [];
  const visit = (directory: string) => {
    const relative = path.relative(root, directory).replaceAll(path.sep, "/") || ".";
    if (relative !== "." && visiblePath && !visiblePath(relative)) return;
    directories.push(relative);

    const manifestPath = path.join(directory, "package.json");
    const relativeManifest = path.posix.join(relative, "package.json");
    if (!visiblePath || visiblePath(relativeManifest)) {
      try {
        const stat = fs.lstatSync(manifestPath);
        if (stat.isSymbolicLink()) throw new TypeError(`Package manifest is a symbolic link: ${manifestPath}`);
        if (!stat.isFile()) {
          throw new TypeError(`Package manifest is not a file: ${manifestPath}`);
        }
        packages.push({ root: directory, relative, manifestPath });
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
      }
    }

    const entries = fs.readdirSync(directory, { withFileTypes: true });
    entries.sort((left, right) => comparePaths(left.name, right.name));
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith(".") && !SKIP_DIRECTORIES.has(entry.name)) {
        visit(path.join(directory, entry.name));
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

/** Read and validate a manifest discovered by scanPackageInventory. */
export function readPackageManifest(packageEntry: Pick<PackageDirectory, "relative" | "manifestPath">, { requireName = false } = {}): Manifest {
  const label = `${packageEntry.relative}/package.json`;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(packageEntry.manifestPath, "utf8")) as Manifest;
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
