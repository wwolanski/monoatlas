import fs from "node:fs";
import path from "node:path";

import { minimatch } from "minimatch";

import { isIgnoredPath } from "#src/features/configuration/index.js";
import { rootToolingConfigGlob } from "#src/features/repository/observations.js";

interface Project { workspaceId: string; fileNames?: readonly string[]; files?: readonly string[] }
interface Inventory {
  files?: readonly { path: string; workspaceId: string; toolingConfig?: boolean }[];
  nodes?: readonly { id: string; workspaceId?: string; root: string; managed?: boolean; toolingEntries?: readonly string[] }[];
  excluded?: readonly (string | object)[];
}
const relative = (root: string, file: string) => path.relative(root, path.resolve(root, file)).split(path.sep).join("/");
const within = (file: string, directory: string) => directory === "." || file === directory || file.startsWith(`${directory}/`);
const technical = (file: string) => file.split("/").some((part, index, parts) =>
  ["node_modules", ".git", ".codegraph", ".monoatlas-cache"].includes(part) || part === ".monoatlas" && parts[index + 1] === ".cache");

/** Canonical project members shared by locality index construction and lookup. */
export function consumerProjectFiles(root: string, project: Project, inventory: Inventory, ignores: readonly string[] = []): string[] {
  const members = new Set((project.fileNames ?? project.files ?? []).map((file) => relative(root, file)));
  const files = (inventory.files ?? []).filter((file) => file.workspaceId === project.workspaceId &&
    !file.toolingConfig && members.has(file.path)).map((file) => file.path);
  const selected = new Set(files);
  const gitExcluded = (inventory.excluded ?? []).flatMap((entry) =>
    typeof entry === "object" && entry !== null && "reason" in entry && entry.reason === "gitignore" &&
    "path" in entry && typeof entry.path === "string" ? [entry.path] : []);
  if (!gitExcluded.length || !inventory.nodes?.length) return files;
  const nodes = [...inventory.nodes].sort((a, b) => b.root.length - a.root.length);
  const realRoot = fs.realpathSync(root);
  const extra: string[] = [];
  for (const file of members) {
    if (selected.has(file) || file === ".." || file.startsWith("../") || path.isAbsolute(file) || technical(file) ||
        isIgnoredPath(file, ignores) || !gitExcluded.some((entry) => within(file, entry))) continue;
    const node = nodes.find((candidate) => within(file, candidate.root));
    if (!node || node.managed === false || (node.workspaceId ?? node.id) !== project.workspaceId) continue;
    const local = path.posix.relative(node.root, file);
    if (node.toolingEntries?.includes(local) || !local.includes("/") && minimatch(local.toLowerCase(), rootToolingConfigGlob)) continue;
    try {
      const real = fs.realpathSync(path.resolve(root, file));
      if (real !== path.resolve(realRoot, file) || !fs.statSync(real).isFile()) continue;
    } catch { continue; }
    extra.push(file);
  }
  return [...files, ...extra.sort()];
}
