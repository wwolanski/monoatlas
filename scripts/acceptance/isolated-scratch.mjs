import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const isolationError = () => new Error(
  "Acceptance scratch must be outside every Git worktree. Set TMPDIR (or TEMP on Windows) to an external directory and retry.",
);

/** Resolve a scratch location and reject it when it is within a Git worktree. */
export function assertIsolatedTemporaryRoot(directory = os.tmpdir()) {
  let resolved;
  try {
    resolved = fs.realpathSync(directory);
  } catch {
    throw isolationError();
  }

  let current = resolved;
  for (;;) {
    if (fs.existsSync(path.join(current, ".git"))) throw isolationError();
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }

  return resolved;
}
