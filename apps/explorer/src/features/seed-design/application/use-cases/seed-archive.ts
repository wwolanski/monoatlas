import { strToU8, zipSync, type Zippable } from "fflate";

import type { RepositorySeedProject } from "@monoatlas/analyzer/architecture";

/** Build a ZIP from every generated entry in the analyzer's repository seed. */
export function seedArchive(project: Pick<RepositorySeedProject, "entries">): Uint8Array {
  const tree = Object.create(null) as Record<string, unknown>;
  const seen = new Set<string>();

  for (const entry of project.entries) {
    const segments = entry.path.split("/");
    if (!entry.path || entry.path.startsWith("/") || /^[a-zA-Z]:/.test(entry.path) || entry.path.includes("\\") ||
      segments.some((segment) => !segment || segment === "." || segment === "..")) {
      throw new Error(`Cannot create seed ZIP: invalid generated path "${entry.path}".`);
    }
    if (seen.has(entry.path)) throw new Error(`Cannot create seed ZIP: duplicate generated path "${entry.path}".`);
    seen.add(entry.path);
    if (entry.kind === "file" && typeof entry.content !== "string") {
      throw new Error(`Cannot create seed ZIP: generated file "${entry.path}" has no content.`);
    }
    let node = tree;
    for (const segment of segments.slice(0, -1)) {
      const current = node[segment];
      if (current instanceof Uint8Array) throw new Error(`Cannot create seed ZIP: "${entry.path}" is inside a generated file.`);
      if (!current) node[segment] = Object.create(null);
      node = node[segment] as Record<string, unknown>;
    }
    const leaf = segments.at(-1)!;
    if (entry.kind === "directory" && Object.hasOwn(node, leaf) && !(node[leaf] instanceof Uint8Array)) continue;
    if (Object.hasOwn(node, leaf)) throw new Error(`Cannot create seed ZIP: generated path "${entry.path}" conflicts with another entry.`);
    node[leaf] = entry.kind === "directory" ? Object.create(null) : strToU8(entry.content!);
  }

  return zipSync(tree as Zippable, { level: 6, mtime: new Date(1980, 0, 1) });
}
