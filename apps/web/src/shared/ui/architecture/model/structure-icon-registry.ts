import { fileIconArtwork } from "@web/shared/ui/architecture/model/file-icon-artwork.js";
import { defaultFileIcon, fileIconKind } from "@web/shared/ui/architecture/model/file-icon-registry.js";
import { folderIconArtwork } from "@web/shared/ui/architecture/model/folder-icon-artwork.js";
import { defaultFolderIcon, folderIconKind } from "@web/shared/ui/architecture/model/folder-icon-registry.js";

import type { SeedProjectEntry } from "@monoatlas/analyzer/architecture";
import type { FolderIconKind, StructureIconName, StructureIconOverrides, StructureIconTarget } from "@web/shared/ui/architecture/model/structure-icons.types.js";
import type { WorkspaceOwner } from "@web/shared/ui/architecture/model/workspace-owner.types.js";

const artwork = { ...folderIconArtwork, ...fileIconArtwork };
const folderNames = Object.keys(folderIconArtwork) as Array<keyof typeof folderIconArtwork>;
const fileNames = Object.keys(fileIconArtwork) as Array<keyof typeof fileIconArtwork>;

export const structureIconChoices = {
  folder: [...folderNames, ...fileNames],
  file: [...fileNames, ...folderNames],
};

const sources = new Map(structureIconChoices.folder.map((name) => {
  const { body, width = 32, height = 32 } = artwork[name];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${body}</svg>`;
  return [name, `data:image/svg+xml,${encodeURIComponent(svg)}`];
}));

export function isStructureIconName(value: unknown): value is StructureIconName {
  return typeof value === "string" && Object.hasOwn(artwork, value);
}

export function structureIconSource(name: StructureIconName): string | undefined {
  return sources.get(name);
}

export function structureIconTarget(
  node: Pick<SeedProjectEntry, "kind" | "path" | "role">,
  workspaceKind?: WorkspaceOwner["kind"],
  declaredKind?: FolderIconKind,
): StructureIconTarget {
  return node.kind === "file"
    ? { kind: "file", fileType: fileIconKind(node.path) }
    : { kind: "folder", folder: folderIconKind({ path: node.path, role: node.role ?? "directory" }, workspaceKind, declaredKind) };
}

export function structureIconName(target: StructureIconTarget, overrides?: StructureIconOverrides): StructureIconName {
  return target.kind === "file"
    ? overrides?.files[target.fileType] ?? defaultFileIcon(target.fileType)
    : overrides?.folders[target.folder] ?? defaultFolderIcon(target.folder);
}
