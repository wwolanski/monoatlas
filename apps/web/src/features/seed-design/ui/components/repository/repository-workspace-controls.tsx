import { CheckIcon, ChevronDownIcon, Cross2Icon, DownloadIcon, GearIcon, MagnifyingGlassIcon, PlusIcon, UploadIcon } from "@radix-ui/react-icons";
import { Button, Dialog, DropdownMenu, IconButton, TextArea, TextField, Tooltip } from "@radix-ui/themes";
import { ChevronsUpDown, LayoutGrid, Settings2 } from "lucide-react";
import { useId, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactElement, type ReactNode } from "react";

import { workspaceKindLabels } from "@web/shared/ui/architecture/model/workspace-owners.js";
import { workspacePresentation } from "@web/shared/ui/architecture/model/workspace-presentation.js";
import { Entity } from "@web/shared/ui/components/entity.js";

import { createPosWmsExample } from "@web/features/seed-design/domain/pos-wms-example.js";
import { exportRepositoryJson, repositoryNavigation } from "@web/features/seed-design/domain/repository-draft.js";
import { ArchitectureChoiceEditor } from "@web/features/seed-design/ui/components/repository/architecture-choice-editor.js";
import { NewOwnerForm } from "@web/features/seed-design/ui/components/repository/new-owner-form.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-workspace-controls.module.css";
import type { WorkspaceDraftPersistence } from "@web/features/seed-design/ui/hooks/workspace-draft.types.js";

import type { ArchitectureChoiceEdit, AuthoredRepositoryConfigV4, RepositoryModelConfig, RepositoryModelReference } from "@monoatlas/analyzer/architecture";
import type { WorkspaceOwner } from "@web/shared/ui/architecture/model/workspace-owner.types.js";

interface RepositoryWorkspaceControlsProps {
  persistence: WorkspaceDraftPersistence;
  owners: ReadonlyMap<string, WorkspaceOwner>;
  activeOwnerRoot?: string;
  onSelectRepository: () => void;
  onSeedSettings: () => void;
  config: RepositoryModelConfig;
  authoredConfig?: AuthoredRepositoryConfigV4;
  onEditChoice: (edit: ArchitectureChoiceEdit) => string | null;
  reference: RepositoryModelReference;
  selectedPath: string;
  text: string;
  notice: string | null;
  error: string | null;
  onSelectPath: (path: string) => void;
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig, path?: string) => string | null;
  onReplaceText: (text: string) => void;
  onImportText: (text: string) => void;
  children: (slots: { scopeControl: ReactNode; saveStatus: ReactNode; repositoryActions: ReactNode; onLoadSystem: () => void }) => ReactNode;
}

const downloadJson = (source: string): string => `data:application/json;charset=utf-8,${encodeURIComponent(`${source}\n`)}`;

const dialogs = {
  add: { title: "Add application or package", description: "What do you want to build? Keep the suggested names or enter your own.", width: "664px" },
  browse: { title: "Browse repository", description: "Select an application, package or directory to configure or inspect.", width: "800px" },
  choices: { title: "Architecture choices", description: "Override an inherited choice or edit its shared template.", width: "664px" },
  configuration: { title: "Repository configuration", description: "Edit the complete design used by the configuration panels and seed export.", width: "800px" },
  example: { title: "Replace this design?", description: "The POS/WMS example will replace the repository design saved in this project. To keep both designs, load the example in a new project.", width: "450px" },
};

function selectEntryByKeyboard(event: KeyboardEvent<HTMLElement>): void {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-navigation-entry]"));
    const current = buttons.indexOf(event.target as HTMLButtonElement);
    if (current < 0 || buttons.length === 0) return;
    event.preventDefault();
    const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)));
    buttons[index]?.focus();
  };


function PersistenceNotice({ persistence }: { persistence: WorkspaceDraftPersistence }): ReactElement | null {
  return <>{(persistence?.conflict || persistence?.issue) && <div className={styles.persistence} aria-live="polite">
      {persistence.conflict ? <>
        <p className={styles.persistenceWarning}>This design changed in another tab.</p>
        <div className={styles.persistenceActions}>
          <Button size="1" variant="soft" onClick={() => persistence.resolveConflict("reload")}>Use the other tab’s draft</Button>
          <Button size="1" variant="ghost" onClick={() => persistence.resolveConflict("keep")}>Keep this tab</Button>
        </div>
      </> : persistence.issue === "invalid" ? <>
        <p className={styles.persistenceWarning}>A saved draft could not be restored. Your current design is new.</p>
        {persistence.message && <p className={styles.persistenceDetail}>{persistence.message}</p>}
        <Button size="1" variant="ghost" onClick={persistence.exportUnreadableDraft}>Download unreadable data</Button>
        <Button size="1" variant="soft" onClick={persistence.removeInvalidDraft}>Discard unreadable saved draft</Button>
      </> : persistence.issue ? <>
        <p className={styles.persistenceWarning}>{persistence.issue === "write-failed" ? "This draft could not be saved in this browser." : "Browser storage is unavailable. This draft is open in this tab only."}</p>
        {persistence.message && <p className={styles.persistenceDetail}>{persistence.message}</p>}
        <Button size="1" variant="soft" onClick={persistence.exportBackup}>Download workspace backup</Button>
      </> : null}
    </div>}</>;
}

export function RepositoryWorkspaceControls({ persistence, owners, activeOwnerRoot, onSelectRepository, onSeedSettings, config, authoredConfig, onEditChoice, reference, selectedPath, text, notice, error, onSelectPath, onEdit, onReplaceText, onImportText, children }: RepositoryWorkspaceControlsProps): ReactElement {
  const [dialog, setDialog] = useState<keyof typeof dialogs | null>(null);
  const [search, setSearch] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const ownerSelectId = useId();
  const ownerSelect = useRef<HTMLSelectElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const exportUrl = useMemo(() => downloadJson(exportRepositoryJson(authoredConfig ?? config)), [authoredConfig, config]);
  const navigation = useMemo(() => repositoryNavigation(reference), [reference]);
  const filtered = useMemo(() => navigation.filter((entry) => `${entry.label} ${entry.path} ${entry.kind}`.toLowerCase().includes(search.toLowerCase())), [navigation, search]);
  const visibleEntries = filtered.slice(0, 200);


  const restoreDialogFocus = (event: Event): void => {
    event.preventDefault();
    const focused = document.activeElement;
    // The closing animation can finish after the editor has already accepted keyboard input.
    if (focused && focused !== document.body && !(event.target instanceof Node && event.target.contains(focused))) return;
    (returnFocus.current?.isConnected ? returnFocus.current : ownerSelect.current)?.focus();
  };

  const importFile = (event: ChangeEvent<HTMLInputElement>): void => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    void file.text().then((contents) => {
      if (!persistence?.restoreBackup(contents)) onImportText(contents);
      setImportError(null);
    }, (failure: unknown) => setImportError(failure instanceof Error ? failure.message : String(failure)))
      .finally(() => { input.value = ""; });
  };

  const loadFullSystemExample = (): void => {
    try {
      const example = createPosWmsExample();
      onImportText(JSON.stringify(example, null, 2));
      setDialog(null);
      setImportError(null);
    } catch (failure) {
      setImportError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  const imported = notice === "Design imported." && !importError;
  const savedAt = !persistence?.issue && !persistence?.conflict ? persistence?.savedAt : null;
  const saveStatus = savedAt || imported ? (
    <Tooltip content={savedAt ? `Saved in this browser at ${new Date(savedAt).toLocaleTimeString()}` : "Design imported"}>
      <span className={styles.saved} tabIndex={0} role="status" aria-label={imported ? "Design imported" : "Saved in this browser"}>
        <CheckIcon />{imported ? "Imported" : "Saved"}
      </span>
    </Tooltip>
  ) : null;
  const message = importError ?? (imported ? null : notice);
  const noticeIsError = Boolean(importError || notice?.startsWith("Import rejected:") || notice?.startsWith("Change rejected:"));
  const repositoryOption = owners.has(".") ? "" : ".";
  const scopeControl = <section className={styles.scopeControl} aria-label="Configuration scope">
    <div className={styles.scopeRow}>
      <label className={styles.scopeLabel} htmlFor={ownerSelectId}><Entity size={32} kind={owners.get(activeOwnerRoot ?? "")?.kind ?? "repository"} /><span>Workspace</span><ChevronsUpDown size={14} /></label>
      <select ref={ownerSelect} id={ownerSelectId} aria-label="Active owner" className={styles.nativeSelect} value={activeOwnerRoot ?? repositoryOption} disabled={Boolean(error)} onChange={(event) => event.target.value === repositoryOption ? onSelectRepository() : onSelectPath(event.target.value)}>
        <option value={repositoryOption}><Settings2 size={16} aria-hidden="true" />Repository settings</option>
        {[...owners.values()].map((owner) => {
          const Icon = workspacePresentation[owner.kind].icon;
          return <option key={owner.root} value={owner.root}><Icon size={16} aria-hidden="true" />{owner.id} · {workspaceKindLabels[owner.kind]}</option>;
        })}
      </select>
      <div className={styles.scopeActions}>
        <Tooltip content="Add workspace"><IconButton variant="surface" color="gray" aria-label="Add application or package" disabled={Boolean(error)} onClick={(event) => {
          returnFocus.current = event.currentTarget;
          setDialog("add");
        }}><PlusIcon /></IconButton></Tooltip>
      </div>
    </div>
    <div className={styles.quick}>
      <Button size="1" variant="ghost" onClick={(event) => {
        returnFocus.current = event.currentTarget;
        setDialog("example");
      }}><LayoutGrid size={14} />Full system example</Button>
      <div className={styles.scopeActions}>
        <Tooltip content="Import design JSON"><IconButton size="2" variant="ghost" color="gray" aria-label="Import design JSON" onClick={() => fileInput.current?.click()}><UploadIcon /></IconButton></Tooltip>
        <Tooltip content="Export design JSON"><a className={styles.exportLink} aria-label="Export design JSON" aria-disabled={Boolean(error)} tabIndex={error ? -1 : 0} href={error ? undefined : exportUrl} download="repository-design.json"><DownloadIcon /></a></Tooltip>
      </div>
    </div>
    {message && <p role={noticeIsError ? "alert" : "status"} className={noticeIsError ? styles.error : styles.notice}>{message}</p>}
    {error && <p role="alert" className={styles.error}>Design needs attention: {error}</p>}
    <PersistenceNotice persistence={persistence} />
  </section>;
  const repositoryActions = <>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger><Button ref={menuTrigger} size="2" variant="ghost" color="gray" aria-label="Repository actions"><GearIcon />Repository<ChevronDownIcon /></Button></DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" onCloseAutoFocus={(event) => { if (dialog) event.preventDefault(); }}>
        <DropdownMenu.Item onSelect={() => { returnFocus.current = menuTrigger.current; setDialog("browse"); }}><MagnifyingGlassIcon />Browse repository…</DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => { returnFocus.current = menuTrigger.current; setDialog("configuration"); }}><GearIcon />Edit configuration JSON…</DropdownMenu.Item>
        {authoredConfig && <DropdownMenu.Item disabled={Boolean(error)} onSelect={() => { returnFocus.current = menuTrigger.current; setDialog("choices"); }}>Edit architecture choice…</DropdownMenu.Item>}
        <DropdownMenu.Item onSelect={onSeedSettings}>Seed settings</DropdownMenu.Item>
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={() => { returnFocus.current = menuTrigger.current; setDialog("example"); }}>Load POS/WMS full-system example</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
    <input ref={fileInput} className={styles.hiddenInput} type="file" accept=".json,application/json" aria-label="Import repository design" onChange={importFile} />
  </>;
  const activeDialog = dialogs[dialog ?? "configuration"];
  return <Dialog.Root open={dialog !== null} onOpenChange={(open) => { if (!open) setDialog(null); }}>
    {children({ scopeControl, saveStatus, repositoryActions, onLoadSystem: () => setDialog("example") })}
    <Dialog.Content className={`${styles.dialog} ${dialog === "configuration" ? styles.configurationDialog : ""}`} maxWidth={activeDialog.width} onCloseAutoFocus={restoreDialogFocus}>
      <div className={styles.dialogHeading}><Dialog.Title>{activeDialog.title}</Dialog.Title><Dialog.Close><IconButton variant="ghost" color="gray" aria-label={`Close ${activeDialog.title}`}><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description className={styles.description}>{activeDialog.description}</Dialog.Description>
      {dialog === "example" && <div className={styles.dialogFooter}><Dialog.Close><Button variant="soft" color="gray">Cancel</Button></Dialog.Close><Button color="red" onClick={loadFullSystemExample}>Replace design</Button></div>}
      {dialog === "add" && <NewOwnerForm config={config} packageDefaults={authoredConfig?.defaults.package} onCreate={(next, path) => {
        const problem = onEdit(() => next, path);
        if (problem) throw new Error(problem);
        setDialog(null);
      }} />}
      {dialog === "browse" && <>
        <TextField.Root size="2" aria-label="Search owners and roles" placeholder="Find an application, package or path…" value={search} onChange={(event) => setSearch(event.target.value)}><TextField.Slot><MagnifyingGlassIcon /></TextField.Slot></TextField.Root>
        <nav className={styles.owners} aria-label="Repository owners and roles" onKeyDown={selectEntryByKeyboard}>
          {visibleEntries.map((entry) => <button data-navigation-entry type="button" key={entry.path} title={entry.path} style={{ paddingInlineStart: `${8 + entry.depth * 12}px` }} aria-current={entry.path === selectedPath ? "true" : undefined} onClick={() => { onSelectPath(entry.path); setDialog(null); }}><span><strong>{entry.label}</strong><small>{entry.path}</small></span><small>{entry.kind}</small></button>)}
          {!filtered.length && <p className={styles.muted}>No matching paths.</p>}
        </nav>
        {filtered.length > 200 && <p className={styles.muted}>Showing 200 of {filtered.length} entries. Search to narrow the list.</p>}
      </>}
      {dialog === "choices" && authoredConfig && <ArchitectureChoiceEditor config={authoredConfig} reference={reference} onApply={onEditChoice} />}
      {dialog === "configuration" && <>
        <TextArea className={styles.jsonEditor} aria-label="Repository configuration" spellCheck={false} value={text} onChange={(event) => onReplaceText(event.target.value)} />
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.dialogFooter}><span className={styles.muted}>{error ? "The last valid design is retained until this JSON is corrected." : "Changes are reflected in the workspace."}</span><Dialog.Close><Button size="2" variant="soft" color="gray">Done</Button></Dialog.Close></div>
      </>}
    </Dialog.Content>
  </Dialog.Root>;
}
