import { authorRepositoryConfiguration } from "@monoatlas/analyzer/architecture";
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from "react";

import { createSeedDesignStore } from "@explorer/features/seed-design/application/state/store/seed-design-store.js";
import { createBrowserProject, deleteBrowserProject, ensureBrowserProject, isProjectListChange, listBrowserProjects, projectDraftKey, renameBrowserProject, resetBrowserProject, selectBrowserProject } from "@explorer/features/seed-design/application/use-cases/browser-projects.js";
import { createSeedDocument } from "@explorer/features/seed-design/application/use-cases/project-seed-design.js";
import { repositoryClientDocument } from "@explorer/features/seed-design/application/use-cases/repository-workspace.js";
import { createWorkspaceDraft, parseWorkspaceDraft, saveWorkspaceDraft } from "@explorer/features/seed-design/application/use-cases/workspace-draft.js";
import type { PersistedWorkspaceDraft, WorkspaceDraft } from "@explorer/features/seed-design/application/use-cases/workspace-draft.types.js";
import { createPosWmsExample } from "@explorer/features/seed-design/domain/pos-wms-example.js";
import { projectRepositoryDraft } from "@explorer/features/seed-design/domain/repository-draft.js";
import { createBrowserWorkspaceDraftStorage } from "@explorer/features/seed-design/infrastructure/storage/workspace-draft-storage.js";
import { ProjectControls, ProjectStart } from "@explorer/features/seed-design/ui/components/projects/project-controls.js";
import { FirstOwnerDialog } from "@explorer/features/seed-design/ui/components/repository/first-owner-dialog.js";

import type { RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

interface BrowserProjectsProps {
  renderStart?: (content: ReactNode, project: ReactNode) => ReactNode;
  children: (id: string, storage: ReturnType<typeof createBrowserWorkspaceDraftStorage>, controls: (flush: () => void) => ReactNode, refresh: () => void) => ReactNode;
}

function ordersExample(): PersistedWorkspaceDraft {
  const sample = createSeedDocument();
  sample.configuration.options = { extensions: { ...sample.configuration.options.extensions, "backend-integration": true, "ui-state": true },
    decisions: { ...sample.configuration.options.decisions, "ui-model": "directory" } };
  const store = createSeedDesignStore(sample);
  const domain = store.getState().projection.project.entries.find((node) => node.role === "domain" && node.owner === "orders" && node.kind === "directory");
  if (domain) store.getState().repositoryActions.selectPath(domain.path);
  return createWorkspaceDraft(store.getState(), "initial");
}

function openProjects() {
  const storage = createBrowserWorkspaceDraftStorage();
  const welcome = "monoatlas.explorer.welcome.v1";
  if (storage.temporary || storage.getItem(welcome)) return storage;
  try {
    storage.setItem(welcome, "seen");
    if (!listBrowserProjects(storage).active) {
      const draft = ordersExample();
      const id = createBrowserProject(storage, "Orders");
      try { saveWorkspaceDraft(storage, draft, projectDraftKey(id)); }
      catch { deleteBrowserProject(storage, id); }
    }
  } catch {
    // When storage is full, the empty state still supports manual creation.
  }
  return storage;
}

export function BrowserProjects({ renderStart, children }: BrowserProjectsProps): ReactElement {
  const [storage] = useState(openProjects);
  const [catalog, setCatalog] = useState(() => listBrowserProjects(storage));
  const [ownerDialog, setOwnerDialog] = useState<string | null>(null);
  const { active, projects } = catalog;
  const refresh = useCallback((): void => setCatalog((current) => listBrowserProjects(storage, current.active?.id)), [storage]);
  useEffect(() => {
    const sync = (event: StorageEvent): void => {
      if (storage.matchesStorageArea(event.storageArea) && isProjectListChange(event.key, event.oldValue, event.newValue)) refresh();
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storage, refresh]);

  const controls = (flush?: () => void): ReactNode => <ProjectControls projects={projects} activeId={active?.id ?? null}
    onCreate={(name) => {
      flush?.();
      const id = createBrowserProject(storage, name);
      setCatalog(listBrowserProjects(storage, id));
    }}
    onSelect={(id) => {
      flush?.();
      selectBrowserProject(storage, id);
      setCatalog(listBrowserProjects(storage, id));
    }}
    onRename={(id, name) => { renameBrowserProject(storage, id, name); refresh(); }}
    onReset={active?.hasDraft ? (id) => { resetBrowserProject(storage, id); refresh(); } : undefined}
    onDelete={(id) => { deleteBrowserProject(storage, id); refresh(); }} />;

  if (active?.hasDraft) return <>{children(active.id, storage, controls, refresh)}</>;

  const start = (draft: WorkspaceDraft | PersistedWorkspaceDraft): void => {
    if (!active) return;
    ensureBrowserProject(storage, active.id);
    const key = projectDraftKey(active.id);
    if (storage.getItem(key) !== null) throw new Error("This project already has a design. Open it to continue editing.");
    saveWorkspaceDraft(storage, draft, key);
    refresh();
  };
  const startDesign = (config: RepositoryModelConfig, path = "."): void => {
    const owner = Object.entries(config.applications).find(([, app]) => config.workspaces[app.workspaceId].root === path);
    const document = repositoryClientDocument(config, owner?.[0] ?? null) ?? createSeedDocument();
    start({ version: 1, tabId: "initial", savedAt: new Date().toISOString(), document,
      repository: { config, baseline: config, text: JSON.stringify(authorRepositoryConfiguration(config), null, 2), selectedPath: path, error: null, notice: null } });
  };
  const importDesign = (source: string): void => {
    const backup = parseWorkspaceDraft(source);
    if (backup) { start(backup); return; }
    const result = projectRepositoryDraft(source);
    if (!result.config) throw new Error(result.error ?? "Choose a repository design JSON file.");
    const workspaces = Object.values(result.config.workspaces);
    startDesign(result.config, workspaces.length === 1 ? workspaces[0].root : ".");
  };
  const startPage = <>
    {storage.temporary && <p role="alert">Browser storage is unavailable. These projects are kept in this tab until it closes. Export your design to keep a copy.</p>}
    <ProjectStart key={active?.id ?? "new"} name={active?.name ?? null} controls={active && renderStart ? null : controls()} onAddOwner={() => setOwnerDialog(active?.id ?? null)}
      onPractice={() => start(ordersExample())} onLoadExample={() => startDesign(createPosWmsExample())} onImport={importDesign} />
    {active && ownerDialog === active.id && <FirstOwnerDialog open onOpenChange={(open) => { if (!open) setOwnerDialog(null); }} onCreate={startDesign} />}
  </>;
  return <>{renderStart ? renderStart(startPage, active ? controls() : null) : startPage}</>;
}
