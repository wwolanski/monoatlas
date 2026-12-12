import { useState } from "react";

import { defaultFileIcon, isFileIconKind } from "@explorer/shared/ui/architecture/model/file-icon-registry.js";
import { defaultFolderIcon, isFolderIconKind } from "@explorer/shared/ui/architecture/model/folder-icon-registry.js";
import { isStructureIconName, structureIconName } from "@explorer/shared/ui/architecture/model/structure-icon-registry.js";

import type { StructureIconName, StructureIconOverrides, StructureIconTarget } from "@explorer/shared/ui/architecture/model/structure-icons.types.js";

const folderStorageKey = "monoatlas.explorer.structure.folder-icons.v1";
const fileStorageKey = "monoatlas.explorer.structure.file-icons.v1";

function readOverrides<Key extends string>(
  storageKey: string,
  isKey: (value: string) => value is Key,
  defaultIcon: (key: Key) => StructureIconName,
): Partial<Record<Key, StructureIconName>> {
  try {
    const stored = window.localStorage.getItem(storageKey);
    const parsed: unknown = stored ? JSON.parse(stored) : null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const overrides: Partial<Record<Key, StructureIconName>> = {};
    for (const [key, name] of Object.entries(parsed)) {
      if (isKey(key) && isStructureIconName(name) && defaultIcon(key) !== name) overrides[key] = name;
    }
    return overrides;
  } catch {
    return {};
  }
}

function updateOverrides<Key extends string>(
  storageKey: string,
  overrides: Partial<Record<Key, StructureIconName>>,
  key: Key,
  name: StructureIconName,
  defaultIcon: StructureIconName,
): Partial<Record<Key, StructureIconName>> {
  const next = { ...overrides };
  if (name === defaultIcon) delete next[key];
  else next[key] = name;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(next));
  } catch { /* The current session can still use the chosen icons. */ }
  return next;
}

interface StructureIconPreferences {
  overrides: StructureIconOverrides;
  setOverride: (target: StructureIconTarget, name: StructureIconName) => void;
}

export function useStructureIconOverrides(): StructureIconPreferences {
  const [overrides, setOverrides] = useState<StructureIconOverrides>(() => ({
    folders: readOverrides(folderStorageKey, isFolderIconKind, defaultFolderIcon),
    files: readOverrides(fileStorageKey, isFileIconKind, defaultFileIcon),
  }));

  const setOverride: StructureIconPreferences["setOverride"] = (target, name) => {
    const defaultIcon = structureIconName(target);
    setOverrides(target.kind === "file"
      ? { ...overrides, files: updateOverrides(fileStorageKey, overrides.files, target.fileType, name, defaultIcon) }
      : { ...overrides, folders: updateOverrides(folderStorageKey, overrides.folders, target.folder, name, defaultIcon) });
  };

  return { overrides, setOverride };
}
