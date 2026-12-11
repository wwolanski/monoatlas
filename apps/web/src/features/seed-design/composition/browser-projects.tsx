import { authorRepositoryConfiguration } from "@monoatlas/analyzer/architecture";
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from "react";

import { createBrowserProject, deleteBrowserProject, ensureBrowserProject, isProjectListChange, listBrowserProjects, projectDraftKey, renameBrowserProject, resetBrowserProject, selectBrowserProject } from "@web/features/seed-design/application/use-cases/browser-projects.js";
import { createSeedDocument } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import { repositoryClientDocument } from "@web/features/seed-design/application/use-cases/repository-workspace.js";
import { parseWorkspaceDraft, saveWorkspaceDraft } from "@web/features/seed-design/application/use-cases/workspace-draft.js";
import type { WorkspaceDraft } from "@web/features/seed-design/application/use-cases/workspace-draft.types.js";
import { createPosWmsExample } from "@web/features/seed-design/domain/pos-wms-example.js";
import { projectRepositoryDraft } from "@web/features/seed-design/domain/repository-draft.js";
import { createBrowserWorkspaceDraftStorage } from "@web/features/seed-design/infrastructure/storage/workspace-draft-storage.js";
import { ProjectControls, ProjectStart } from "@web/features/seed-design/ui/components/projects/project-controls.js";
import { FirstOwnerDialog } from "@web/features/seed-design/ui/components/repository/first-owner-dialog.js";

import type { RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

interface BrowserProjectsProps {
  renderStart?: (content: ReactNode) => ReactNode;
  children: (id: string, storage: ReturnType<typeof createBrowserWorkspaceDraftStorage>, controls: (flush: () => void) => ReactNode, refresh: () => void) => ReactNode;
}

export function BrowserProjects({ renderStart, children }: BrowserProjectsProps): ReactElement {
  const [storage] = useState(createBrowserWorkspaceDraftStorage);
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

  const start = (draft: WorkspaceDraft): void => {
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
    startDesign(result.config);
  };
  const startPage = <>
    {storage.temporary && <p role="alert">Browser storage is unavailable. These projects are kept in this tab until it closes. Export your design to keep a copy.</p>}
    <ProjectStart key={active?.id ?? "new"} name={active?.name ?? null} controls={controls()} onAddOwner={() => setOwnerDialog(active?.id ?? null)}
      onLoadExample={() => startDesign(createPosWmsExample())} onImport={importDesign} />
    {active && ownerDialog === active.id && <FirstOwnerDialog open onOpenChange={(open) => { if (!open) setOwnerDialog(null); }} onCreate={startDesign} />}
  </>;
  return <>{renderStart ? renderStart(startPage) : startPage}</>;
}
