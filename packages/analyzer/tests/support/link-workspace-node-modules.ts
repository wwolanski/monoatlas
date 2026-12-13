import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const workspaceNodeModules = fileURLToPath(new URL("../../../../node_modules", import.meta.url));

/** Make workspace-installed runtime packages visible to a temporary seeded project. */
export function linkWorkspaceNodeModules(root: string): void {
  if (!fs.existsSync(workspaceNodeModules)) throw new Error("Workspace dependencies are not installed.");
  fs.symlinkSync(workspaceNodeModules, path.join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
}
