import { ChevronDownIcon, Cross2Icon, DownloadIcon, GearIcon, MagnifyingGlassIcon, PlusIcon, UploadIcon } from "@radix-ui/react-icons";
import { Button, Dialog, DropdownMenu, IconButton, TextArea, TextField, Tooltip } from "@radix-ui/themes";
import { createSystemSeedDesign, createSystemSeedProject, repositoryModelCatalog, type PackageContract, type RepositoryApplication, type RepositoryModelConfig, type RepositoryModelReference } from "@repoatlas/analyzer/architecture";
import { useMemo, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactElement, type ReactNode } from "react";

import { addRepositoryApplication, addRepositoryPackage, exportRepositoryJson, repositoryNavigation, repositoryPackageKinds } from "@web/features/seed-design/domain/repository-draft.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-workspace-controls.module.css";

interface RepositoryWorkspaceControlsProps {
  config: RepositoryModelConfig;
  reference: RepositoryModelReference;
  selectedPath: string;
  text: string;
  notice: string | null;
  error: string | null;
  onSelectPath: (path: string) => void;
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig) => void;
  onReplaceText: (text: string) => void;
  onImportText: (text: string) => void;
  children: (slots: { scopeControl: ReactNode; repositoryActions: ReactNode }) => ReactNode;
}

const downloadJson = (source: string): string => `data:application/json;charset=utf-8,${encodeURIComponent(`${source}\n`)}`;

export function RepositoryWorkspaceControls({ config, reference, selectedPath, text, notice, error, onSelectPath, onEdit, onReplaceText, onImportText, children }: RepositoryWorkspaceControlsProps): ReactElement {
  const [dialog, setDialog] = useState<"configuration" | "add" | "browse" | null>(null);
  const [search, setSearch] = useState("");
  const [newId, setNewId] = useState("");
  const [newKind, setNewKind] = useState("react-client");
  const [newOwnerError, setNewOwnerError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const navigation = useMemo(() => repositoryNavigation(reference), [reference]);
  const filtered = useMemo(() => navigation.filter((entry) => `${entry.label} ${entry.path} ${entry.kind}`.toLowerCase().includes(search.toLowerCase())), [navigation, search]);
  const visibleEntries = filtered.slice(0, 200);
  const packageKinds = repositoryPackageKinds();
  const ownerOptions = [
    { path: ".", label: "Repository settings" },
    ...reference.applications.map((application) => ({ path: application.root, label: `${application.id} · application` })),
    ...reference.packages.map((pkg) => ({ path: pkg.root, label: `${pkg.id} · package` })),
    ...reference.unmanaged.map((owner) => ({ path: owner.root, label: `${owner.id} · unmanaged` })),
  ];
  const activeOwnerPath = ownerOptions.filter((owner) => selectedPath === owner.path || owner.path !== "." && selectedPath.startsWith(`${owner.path}/`))
    .sort((left, right) => right.path.length - left.path.length)[0]?.path ?? ".";

  const selectEntryByKeyboard = (event: KeyboardEvent<HTMLElement>): void => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-navigation-entry]"));
    const current = buttons.indexOf(event.target as HTMLButtonElement);
    if (current < 0 || buttons.length === 0) return;
    event.preventDefault();
    const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)));
    buttons[index]?.focus();
  };

  const importFile = (event: ChangeEvent<HTMLInputElement>): void => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    void file.text().then((contents) => {
      onImportText(contents);
      setImportError(null);
    }, (failure: unknown) => setImportError(failure instanceof Error ? failure.message : String(failure)))
      .finally(() => { input.value = ""; });
  };

  const loadFullSystemExample = (): void => {
    try {
      const example = createSystemSeedProject(createSystemSeedDesign()).config;
      onImportText(JSON.stringify(example, null, 2));
      setImportError(null);
    } catch (failure) {
      setImportError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  const addOwner = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (error) return;
    try {
      const next = packageKinds.includes(newKind as PackageContract["kind"])
        ? addRepositoryPackage(config, newId.trim(), newKind as PackageContract["kind"])
        : addRepositoryApplication(config, newId.trim(), newKind as RepositoryApplication["profile"]["id"]);
      onEdit(() => next);
      setNewId("");
      setNewOwnerError(null);
      setDialog(null);
    } catch (failure) {
      setNewOwnerError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  const scopeControl = <section className={styles.scopeControl} aria-label="Configuration scope">
    <div className={styles.scopeRow}>
      <select aria-label="Active owner" className={styles.nativeSelect} value={activeOwnerPath} disabled={Boolean(error)} onChange={(event) => onSelectPath(event.target.value)}>
        {ownerOptions.map((owner) => <option key={`${owner.path}:${owner.label}`} value={owner.path}>{owner.label}</option>)}
      </select>
      <Tooltip content="Add application or package"><IconButton size="2" variant="ghost" color="gray" aria-label="Add application or package" disabled={Boolean(error)} onClick={(event) => { returnFocus.current = event.currentTarget; setNewOwnerError(null); setDialog("add"); }}><PlusIcon /></IconButton></Tooltip>
    </div>
    {(notice || importError) && <p role={importError || notice?.startsWith("Import rejected:") ? "alert" : "status"} className={importError || notice?.startsWith("Import rejected:") ? styles.error : styles.notice}>{importError ?? notice}</p>}
    {error && <p role="alert" className={styles.error}>Design needs attention: {error}</p>}
  </section>;
  const repositoryActions = <>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger><Button ref={menuTrigger} size="2" variant="ghost" color="gray" aria-label="Repository actions"><GearIcon />Repository<ChevronDownIcon /></Button></DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" onCloseAutoFocus={(event) => { if (dialog) event.preventDefault(); }}>
        <DropdownMenu.Item onSelect={() => fileInput.current?.click()}><UploadIcon />Import design JSON…</DropdownMenu.Item>
        <DropdownMenu.Item asChild disabled={Boolean(error)}><a aria-label="Export repository design" href={error ? undefined : downloadJson(exportRepositoryJson(config))} download="repository-design.json"><DownloadIcon />Export design JSON</a></DropdownMenu.Item>
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={() => { returnFocus.current = menuTrigger.current; setDialog("browse"); }}><MagnifyingGlassIcon />Browse repository…</DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => { returnFocus.current = menuTrigger.current; setDialog("configuration"); }}><GearIcon />Edit configuration JSON…</DropdownMenu.Item>
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={loadFullSystemExample}>Load full system example</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
    <input ref={fileInput} className={styles.hiddenInput} type="file" accept=".json,application/json" aria-label="Import repository design" onChange={importFile} />
  </>;
  const title = dialog === "add" ? "Add application or package" : dialog === "browse" ? "Browse repository" : "Repository configuration";
  return <Dialog.Root open={dialog !== null} onOpenChange={(open) => { if (!open) setDialog(null); }}>
    {children({ scopeControl, repositoryActions })}
    <Dialog.Content className={`${styles.dialog} ${dialog === "configuration" ? styles.configurationDialog : ""}`} maxWidth={dialog === "add" ? "440px" : "800px"} onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus.current?.focus(); }}>
      <div className={styles.dialogHeading}><Dialog.Title>{title}</Dialog.Title><Dialog.Close><IconButton variant="ghost" color="gray" aria-label={`Close ${title}`}><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description className={styles.description}>{dialog === "add" ? "Declare an application or a shared package in this repository." : dialog === "browse" ? "Select an application, package or directory to configure or inspect." : "Edit the complete design used by the configuration panels and seed export."}</Dialog.Description>
      {dialog === "add" && <form className={styles.form} onSubmit={addOwner}>
        <label className={styles.field}>ID<TextField.Root autoFocus size="2" value={newId} onChange={(event) => setNewId(event.target.value)} placeholder="billing" aria-label="New owner ID" disabled={Boolean(error)} /></label>
        <label className={styles.field}>Type<select aria-label="New owner kind" className={styles.nativeSelect} value={newKind} disabled={Boolean(error)} onChange={(event) => setNewKind(event.target.value)}>
          {Object.entries(repositoryModelCatalog.profiles).map(([id, profile]) => <option key={id} value={id}>{profile.label}</option>)}
          {packageKinds.map((kind) => <option key={kind} value={kind}>{kind} package</option>)}
        </select></label>
        {newOwnerError && <p className={styles.error} role="alert">{newOwnerError}</p>}
        <div className={styles.dialogFooter}><Dialog.Close><Button size="2" variant="soft" color="gray">Cancel</Button></Dialog.Close><Button size="2" type="submit" disabled={Boolean(error) || !newId.trim()}>Add</Button></div>
      </form>}
      {dialog === "browse" && <>
        <TextField.Root size="2" aria-label="Search owners and roles" placeholder="Find an application, package or path…" value={search} onChange={(event) => setSearch(event.target.value)}><TextField.Slot><MagnifyingGlassIcon /></TextField.Slot></TextField.Root>
        <nav className={styles.owners} aria-label="Repository owners and roles" onKeyDown={selectEntryByKeyboard}>
          {visibleEntries.map((entry) => <button data-navigation-entry type="button" key={entry.path} title={entry.path} style={{ paddingInlineStart: `${8 + entry.depth * 12}px` }} aria-current={entry.path === selectedPath ? "true" : undefined} onClick={() => { onSelectPath(entry.path); setDialog(null); }}><span><strong>{entry.label}</strong><small>{entry.path}</small></span><small>{entry.kind}</small></button>)}
          {!filtered.length && <p className={styles.muted}>No matching paths.</p>}
        </nav>
        {filtered.length > 200 && <p className={styles.muted}>Showing 200 of {filtered.length} entries. Search to narrow the list.</p>}
      </>}
      {dialog === "configuration" && <>
        <TextArea className={styles.jsonEditor} aria-label="Repository configuration" spellCheck={false} value={text} onChange={(event) => onReplaceText(event.target.value)} />
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.dialogFooter}><span className={styles.muted}>{error ? "The last valid design is retained until this JSON is corrected." : "Changes are reflected in the workspace."}</span><Dialog.Close><Button size="2" variant="soft" color="gray">Done</Button></Dialog.Close></div>
      </>}
    </Dialog.Content>
  </Dialog.Root>;
}
