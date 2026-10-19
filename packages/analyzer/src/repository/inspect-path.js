import fs from "node:fs";
import path from "node:path";

function refusal(code, message) {
  return Object.assign(new Error(message), { code, stage: "inspection" });
}

/** Observe one path without following symlinks or enumerating repository contents. */
export function observeRepositoryPath(root, target) {
  const relative = path.relative(root, target);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw refusal("OUTSIDE_REPOSITORY", `Cannot inspect "${target}" outside repository "${root}".`);
  }
  const parts = relative.split(path.sep).filter(Boolean);
  let current = root;
  let stat = fs.lstatSync(root);
  // A repository may itself be opened through a symlink; its real root is the boundary.
  if (stat.isSymbolicLink()) stat = fs.statSync(root);
  for (const [index, part] of parts.entries()) {
    if (!stat.isDirectory()) {
      throw refusal("NOT_A_DIRECTORY", `Cannot inspect "${target}": ancestor "${current}" is not a directory.`);
    }
    current = path.join(current, part);
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (error.code === "ENOENT") return { exists: false, kind: "missing" };
      throw refusal(error.code, `Cannot inspect "${current}": ${error.message}`);
    }
    if (stat.isSymbolicLink()) {
      throw refusal("SYMLINK_PATH", `Cannot classify "${target}": "${parts.slice(0, index + 1).join("/")}" is a symbolic link. Inspect its real repository path directly.`);
    }
  }
  return { exists: true, kind: stat.isDirectory() ? "directory" : stat.isFile() ? "file" : "other" };
}
