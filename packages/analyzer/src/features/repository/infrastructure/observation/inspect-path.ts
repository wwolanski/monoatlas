import fs from "node:fs";
import path from "node:path";

function refusal(code: string | undefined, message: string) {
  return Object.assign(new Error(message), { code, stage: "inspection" });
}

function isWithinRoot(root: string, target: string) {
  const relative = path.relative(root, target);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** Map a canonical root address to its opened alias without following target links. */
export function normalizeRepositoryTargetWith(filesystem: typeof fs, root: string, target: string): string {
  if (isWithinRoot(root, target)) return target;
  const realRoot = filesystem.realpathSync(root);
  if (!isWithinRoot(realRoot, target)) return target;
  // Preserve every target component so observation still refuses interior symlinks.
  return path.resolve(root, path.relative(realRoot, target));
}

export const normalizeRepositoryTarget = normalizeRepositoryTargetWith.bind(undefined, fs);

/** Observe one path without following symlinks or enumerating repository contents. */
export function observeRepositoryPathWith(filesystem: typeof fs, root: string, target: string): { exists: boolean; kind: string; } {
  const relative = path.relative(root, target);
  if (!isWithinRoot(root, target)) {
    throw refusal("OUTSIDE_REPOSITORY", `Cannot inspect "${target}" outside repository "${root}".`);
  }
  const parts = relative.split(path.sep).filter(Boolean);
  let current = root;
  let stat = filesystem.lstatSync(root);
  // A repository may itself be opened through a symlink; its real root is the boundary.
  if (stat.isSymbolicLink()) stat = filesystem.statSync(root);
  for (const [index, part] of parts.entries()) {
    if (!stat.isDirectory()) {
      throw refusal("NOT_A_DIRECTORY", `Cannot inspect "${target}": ancestor "${current}" is not a directory.`);
    }
    current = path.join(current, part);
    try {
      stat = filesystem.lstatSync(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { exists: false, kind: "missing" };
      throw refusal((error as NodeJS.ErrnoException).code, `Cannot inspect "${current}": ${error instanceof Error ? error.message : String(error)}`);
    }
    if (stat.isSymbolicLink()) {
      throw refusal("SYMLINK_PATH", `Cannot classify "${target}": "${parts.slice(0, index + 1).join("/")}" is a symbolic link. Inspect its real repository path directly.`);
    }
  }
  return { exists: true, kind: stat.isDirectory() ? "directory" : stat.isFile() ? "file" : "other" };
}

export const observeRepositoryPath = observeRepositoryPathWith.bind(undefined, fs);
