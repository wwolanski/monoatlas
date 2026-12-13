import { Button, Dialog, DropdownMenu, TextField } from "@radix-ui/themes";
import { ArrowRight, ChevronDown, FolderPlus, FolderOpen, GraduationCap, Layers3, Pencil, Trash2, Upload } from "lucide-react";
import { useRef, useState, type ChangeEvent, type FormEvent, type ReactElement, type ReactNode } from "react";

import { Entity } from "@web/shared/ui/components/entity.js";

import type { BrowserProjectCatalog } from "@web/features/seed-design/application/use-cases/browser-projects.types.js";
import styles from "@web/features/seed-design/ui/components/projects/project-controls.module.css";

interface ProjectControlsProps {
  projects: BrowserProjectCatalog["projects"];
  activeId: string | null;
  onCreate: (name: string) => void;
  onSelect: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onReset?: (id: string) => void;
}

export function ProjectControls({ projects, activeId, onCreate, onSelect, onRename, onDelete, onReset }: ProjectControlsProps): ReactElement {
  const [dialog, setDialog] = useState<"new" | "rename" | "delete" | "reset" | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [menuError, setMenuError] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const active = projects.find((project) => project.id === activeId) ?? null;

  const openDialog = (next: "new" | "rename" | "delete" | "reset"): void => {
    setName(next === "rename" ? active?.name ?? "" : "");
    setError(null);
    setDialog(next);
  };

  const submitName = (event: FormEvent): void => {
    event.preventDefault();
    const nextName = name.trim();
    if (!nextName) {
      setError("Enter a project name.");
      return;
    }
    try {
      if (dialog === "new") onCreate(nextName);
      if (dialog === "rename" && active) onRename(active.id, nextName);
      setDialog(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  const confirmRemoval = (): void => {
    if (!active) return;
    try {
      if (dialog === "reset") onReset?.(active.id);
      if (dialog === "delete") onDelete(active.id);
      setDialog(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  const selectProject = (id: string): void => {
    try {
      onSelect(id);
      setMenuError(null);
    } catch (failure) {
      setMenuError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  const title = dialog === "new" ? "New project" : dialog === "rename" ? "Rename project" : dialog === "reset" ? "Reset project" : "Delete project";

  return <section className={styles.projectControls} aria-label="Projects">
    {active ? <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          <Button ref={trigger} size="2" variant="soft" color="gray" className={styles.currentProject} title={active.name} aria-label={`Current project: ${active.name}`}>
            <FolderOpen size={16} /><span className={styles.currentProjectLabel}>{active.name}</span><ChevronDown size={14} />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" className={styles.menu}>
          <DropdownMenu.Label>Projects in this browser</DropdownMenu.Label>
          {projects.map((project) => <DropdownMenu.Item key={project.id} onSelect={() => selectProject(project.id)} disabled={project.id === active.id}>
            <span className={styles.menuProjectName} title={project.name}>{project.name}</span>
          </DropdownMenu.Item>)}
          <DropdownMenu.Separator />
          <DropdownMenu.Item onSelect={() => openDialog("new")}><FolderPlus size={15} />New project</DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => openDialog("rename")}><Pencil size={15} />Rename project</DropdownMenu.Item>
          {onReset && <DropdownMenu.Item onSelect={() => openDialog("reset")}><Layers3 size={15} />Reset project…</DropdownMenu.Item>}
          <DropdownMenu.Item color="red" onSelect={() => openDialog("delete")}><Trash2 size={15} />Delete project</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root> : null}
    <Button ref={active ? undefined : trigger} variant={active ? "soft" : "solid"} size="2" onClick={() => openDialog("new")}><FolderPlus size={15} />New project</Button>
    {menuError && <p className={styles.error} role="alert">{menuError}</p>}

    <Dialog.Root open={dialog !== null} onOpenChange={(open) => { if (!open) setDialog(null); }}>
      <Dialog.Content className={styles.dialog} maxWidth="390px" onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (trigger.current?.isConnected) trigger.current.focus();
      }}>
        <Dialog.Title className={styles.dialogTitle}>{dialog === "new" ? <FolderPlus /> : dialog === "rename" ? <Pencil /> : dialog === "delete" ? <Trash2 /> : <Layers3 />}{title}</Dialog.Title>
        {dialog === "new" || dialog === "rename" ? <form className={styles.form} onSubmit={submitName}>
          <Dialog.Description>{dialog === "new" ? "Start a separate repository design in this browser." : "Choose a new name for this project."}</Dialog.Description>
          <label className={styles.field}>Project name
            <TextField.Root autoFocus aria-label="Project name" value={name} onChange={(event) => setName(event.target.value)} placeholder="My repository" />
          </label>
          {error && <p className={styles.error} role="alert">{error}</p>}
          <div className={styles.actions}><Dialog.Close><Button type="button" variant="soft" color="gray">Cancel</Button></Dialog.Close><Button type="submit">{dialog === "new" ? "Create project" : "Save name"}</Button></div>
        </form> : <div className={styles.form}>
          <Dialog.Description>{dialog === "reset"
            ? <>Reset “{active?.name}” to a clean repository design? The project name will be kept.</>
            : <>Delete “{active?.name}” and its repository design from this browser?</>}</Dialog.Description>
          {error && <p className={styles.error} role="alert">{error}</p>}
          <div className={styles.actions}><Dialog.Close><Button variant="soft" color="gray">Cancel</Button></Dialog.Close><Button color="red" onClick={confirmRemoval}>{title}</Button></div>
        </div>}
      </Dialog.Content>
    </Dialog.Root>
  </section>;
}

interface ProjectStartProps {
  name: string | null;
  controls: ReactNode;
  onAddOwner: () => void;
  onPractice: () => void;
  onLoadExample: () => void;
  onImport: (source: string) => void;
}

export function ProjectStart({ name, controls, onAddOwner, onPractice, onLoadExample, onImport }: ProjectStartProps): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const importFile = (event: ChangeEvent<HTMLInputElement>): void => {
    const target = event.currentTarget;
    const file = target.files?.[0];
    if (!file) return;
    void file.text().then((source) => {
      onImport(source);
      setError(null);
    }).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)))
      .finally(() => { target.value = ""; });
  };

  const runChoice = (action: () => void): void => {
    try {
      action();
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  return <section className={styles.startPage} aria-label={name ? `Start designing ${name}` : "Projects"}>
    {name ? <>
      {controls && <header className={styles.startHeader}>{controls}</header>}
      <section className={styles.startCard} aria-labelledby="project-start-title">
        <div className={styles.kicker}><FolderOpen size={16} />{name}</div>
        <h1 id="project-start-title">Choose how to begin</h1>
        <p>Every example is editable. Changes stay in this project in your browser.</p>
        <div className={styles.choices}>
          <button type="button" className={styles.choice} onClick={() => runChoice(onAddOwner)}>
            <Entity kind="project" size={38} />
            <span><strong>Add application or package</strong><small>Start with a React client, Node server, or shared package.</small></span>
            <ArrowRight size={16} aria-hidden />
          </button>
          <button type="button" className={styles.choice} onClick={() => runChoice(onPractice)}>
            <span className={styles.choiceIcon}><GraduationCap size={20} aria-hidden /></span>
            <span><strong>Practice with Orders</strong><small>Change a React feature and see the effects in the tree.</small></span>
            <ArrowRight size={16} aria-hidden />
          </button>
          <button type="button" className={styles.choice} onClick={() => runChoice(onLoadExample)}>
            <Entity kind="system" size={38} />
            <span><strong>POS/WMS full-system example</strong><small>Connect a React checkout and Node API. Compare flat contracts, layered core and feature-layered warehouse packages.</small></span>
            <ArrowRight size={16} aria-hidden />
          </button>
          <button type="button" className={styles.choice} onClick={() => input.current?.click()}>
            <span className={styles.choiceIcon}><Upload size={19} aria-hidden /></span>
            <span><strong>Import design JSON</strong><small>Continue from an existing repository design.</small></span>
            <ArrowRight size={16} aria-hidden />
          </button>
        </div>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <input ref={input} className={styles.hiddenInput} type="file" accept=".json,application/json" aria-label="Import design JSON" onChange={importFile} />
      </section>
    </> : <section className={styles.noProjects}>
      <div className={styles.startIcon}><Layers3 size={22} /></div>
      <h1>Create a project to begin</h1>
      <p>Keep a separate repository design for each project in this browser.</p>
      {controls}
    </section>}
  </section>;
}
