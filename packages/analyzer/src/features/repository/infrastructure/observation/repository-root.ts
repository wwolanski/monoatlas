import fs from "node:fs";
import path from "node:path";

function exists(filePath: string) {
  return fs.existsSync(filePath);
}

function startingDirectory(start: string) {
  const absolute = path.resolve(start);
  try {
    if (fs.statSync(absolute).isFile()) return path.dirname(absolute);
  } catch {
    // A caller may pass a directory that will be created by init shortly.
  }
  return absolute;
}

function findAncestor(start: string, predicate: (directory: string) => boolean) {
  let directory = startingDirectory(start);
  while (true) {
    if (predicate(directory)) return directory;
    const parent = path.dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

export function gitRoot(start: string): string | null {
  return findAncestor(start, (directory) => exists(path.join(directory, ".git")));
}

function monoAtlasRoot(start: string) {
  return findAncestor(
    start,
    (directory) => exists(path.join(directory, ".monoatlas")),
  );
}

function packageRoot(start: string) {
  return findAncestor(
    start,
    (directory) => exists(path.join(directory, "package.json")),
  );
}

function contains(parent: string, child: string) {
  return parent === child || child.startsWith(`${parent}${path.sep}`);
}

/**
 * Resolve the repository root for a command started in any subdirectory.
 *
 * A Git worktree is the strongest signal because a monorepo can contain
 * several package.json files. Outside Git, an existing .monoatlas directory
 * or the nearest package.json provides a useful fallback. If none exists,
 * the caller's directory is treated as the root (which keeps init usable in
 * a newly created or non-JavaScript repository).
 */
export function resolveRepositoryRootWith(useGitRoot: typeof gitRoot, start = process.cwd()): string {
  const directory = startingDirectory(start);
  const repositoryGitRoot = useGitRoot(directory);
  if (repositoryGitRoot) return repositoryGitRoot;

  const atlasRoot = monoAtlasRoot(directory);
  const repositoryPackageRoot = packageRoot(directory);
  if (!atlasRoot) return repositoryPackageRoot ?? directory;
  if (!repositoryPackageRoot) return atlasRoot;

  // Both paths are ancestors of the starting directory. Prefer the outer
  // marker when an old nested .monoatlas and a package root disagree.
  if (contains(atlasRoot, repositoryPackageRoot)) return atlasRoot;
  if (contains(repositoryPackageRoot, atlasRoot)) return repositoryPackageRoot;
  return atlasRoot;
}
