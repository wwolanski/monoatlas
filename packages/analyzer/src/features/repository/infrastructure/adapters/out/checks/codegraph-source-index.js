import fs from "node:fs";
import path from "node:path";

import { CODEGRAPH_GITIGNORE_PATH } from "#src/features/architecture/domain/codegraph-source-index.js";

export function readCodeGraphGitignore(root) {
  const filename = path.join(root, CODEGRAPH_GITIGNORE_PATH);
  try {
    if (!fs.lstatSync(filename).isFile()) throw new Error("The root .gitignore must be a regular file.");
    return fs.readFileSync(filename, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
