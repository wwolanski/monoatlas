import { Cross2Icon, MagnifyingGlassIcon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton, Link, SegmentedControl, TextField, Tooltip } from "@radix-ui/themes";
import { Paintbrush } from "lucide-react";
import { useState, type ReactElement } from "react";

import { fileIconKinds, isFileIconKind } from "@explorer/shared/ui/architecture/model/file-icon-registry.js";
import { folderIconKinds } from "@explorer/shared/ui/architecture/model/folder-icon-registry.js";
import { structureIconChoices, structureIconName } from "@explorer/shared/ui/architecture/model/structure-icon-registry.js";
import { StructureIcon } from "@explorer/shared/ui/components/architecture/structure-icon.js";
import { FieldSelect } from "@explorer/shared/ui/components/fields.js";

import styles from "@explorer/features/architecture-explorer/ui/components/tree/structure-icon-picker.module.css";

import type { FileIconKind, StructureIconName, StructureIconOverrides, StructureIconTarget } from "@explorer/shared/ui/architecture/model/structure-icons.types.js";

interface StructureIconPickerProps {
  selectedTarget?: StructureIconTarget;
  fileTypes: readonly FileIconKind[];
  overrides: StructureIconOverrides;
  onChange: (target: StructureIconTarget, name: StructureIconName) => void;
}

const defaultFolderTarget = { kind: "folder", folder: "default" } as const;
const defaultFileTarget = { kind: "file", fileType: ".ts" } as const;

export function StructureIconPicker({ selectedTarget = defaultFolderTarget, fileTypes, overrides, onChange }: StructureIconPickerProps): ReactElement {
  const [target, setTarget] = useState(selectedTarget);
  const [query, setQuery] = useState("");
  const defaultIcon = structureIconName(target);
  const activeIcon = structureIconName(target, overrides);
  const search = query.trim().toLowerCase().replace(/\s+/gu, "-");
  const matches = structureIconChoices[target.kind].filter((name) => name.includes(search));
  const fileOptions = [...new Set([...fileIconKinds, ...fileTypes, ...Object.keys(overrides.files).filter(isFileIconKind)])]
    .sort()
    .map((value) => ({ value, label: value === "no-extension" ? "Files without an extension" : value }));

  return <Dialog.Root onOpenChange={(open) => {
    if (open) { setTarget(selectedTarget); setQuery(""); }
  }}>
    <Tooltip content="Structure icons">
      <Dialog.Trigger><IconButton variant="ghost" color="gray" size="1" aria-label="Structure icons"><Paintbrush size={15} /></IconButton></Dialog.Trigger>
    </Tooltip>
    <Dialog.Content maxWidth="520px" className={styles.dialog}>
      <div className={styles.heading}>
        <Dialog.Title as="h2" mb="0">Structure icons</Dialog.Title>
        <Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close structure icons"><Cross2Icon /></IconButton></Dialog.Close>
      </div>
      <Dialog.Description size="2" color="gray">
        Choose an icon for a folder or file type. Your choice applies across projects in this browser.
      </Dialog.Description>
      <SegmentedControl.Root aria-label="Icon category" value={target.kind} onValueChange={(kind) => {
        setTarget(kind === selectedTarget.kind ? selectedTarget : kind === "file" ? defaultFileTarget : defaultFolderTarget);
        setQuery("");
      }}>
        <SegmentedControl.Item value="folder">Folders</SegmentedControl.Item>
        <SegmentedControl.Item value="file">Files</SegmentedControl.Item>
      </SegmentedControl.Root>
      <div className={styles.controls}>
        {target.kind === "file"
          ? <FieldSelect label="File type" value={target.fileType} options={fileOptions}
            onValueChange={(fileType) => setTarget({ kind: "file", fileType })} />
          : <FieldSelect label="Folder type" value={target.folder} options={folderIconKinds}
            onValueChange={(folder) => setTarget({ kind: "folder", folder })} />}
        <Button type="button" size="2" variant="soft" color="gray" disabled={activeIcon === defaultIcon} onClick={() => onChange(target, defaultIcon)}>
          <StructureIcon kind={target.kind} name={defaultIcon} size={16} /> Reset to default
        </Button>
      </div>
      <TextField.Root type="search" aria-label="Search icons" placeholder="Search icons…" value={query} onChange={(event) => setQuery(event.target.value)}>
        <TextField.Slot><MagnifyingGlassIcon /></TextField.Slot>
      </TextField.Root>
      {matches.length > 0
        ? <div className={styles.grid} role="group" aria-label="Available icons">
          {matches.map((name) => <Button key={name} type="button" variant={activeIcon === name ? "soft" : "ghost"} color={activeIcon === name ? "iris" : "gray"}
            className={styles.option} aria-pressed={activeIcon === name} onClick={() => onChange(target, name)}>
            <StructureIcon kind={target.kind} name={name} size={22} /> <span>{name.replaceAll("-", " ")}</span>
          </Button>)}
        </div>
        : <p className={styles.empty} role="status">No matching icons.</p>}
      <p className={styles.credit}>
        Artwork by <Link href="https://github.com/vscode-icons/vscode-icons/tree/v12.6.0" target="_blank" rel="noreferrer">VSCode Icons contributors</Link>
        {" · "}<Link href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</Link>
      </p>
    </Dialog.Content>
  </Dialog.Root>;
}
