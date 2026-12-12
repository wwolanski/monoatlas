import type { fileIconArtwork } from "@explorer/shared/ui/architecture/model/file-icon-artwork.js";
import type { folderIconArtwork } from "@explorer/shared/ui/architecture/model/folder-icon-artwork.js";
import type { folderIconKinds } from "@explorer/shared/ui/architecture/model/folder-icon-registry.js";

export type FolderIconName = keyof typeof folderIconArtwork;
export type FolderIconKind = (typeof folderIconKinds)[number]["value"];
export type FileIconKind = `.${string}` | "no-extension" | "package.json";

export type StructureIconName = FolderIconName | keyof typeof fileIconArtwork;
export type StructureIconTarget =
  | { kind: "folder"; folder: FolderIconKind }
  | { kind: "file"; fileType: FileIconKind };

export interface StructureIconOverrides {
  folders: Partial<Record<FolderIconKind, StructureIconName>>;
  files: Partial<Record<FileIconKind, StructureIconName>>;
}
