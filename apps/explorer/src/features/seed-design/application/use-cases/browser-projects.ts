import type { BrowserProjectCatalog, ProjectStorage } from "@explorer/features/seed-design/application/use-cases/browser-projects.types.js";
import { WORKSPACE_DRAFT_STORAGE_KEY } from "@explorer/features/seed-design/application/use-cases/workspace-draft.js";

const namePrefix = "monoatlas.explorer.structure.project.name.v1.";
const draftPrefix = "monoatlas.explorer.structure.project.draft.v1.";
const activeKey = "monoatlas.explorer.structure.project.active.v1";
const previousId = "previous-design";

export function projectDraftKey(id: string): string {
  return id === previousId ? WORKSPACE_DRAFT_STORAGE_KEY : draftPrefix + id;
}

export function listBrowserProjects(storage: ProjectStorage, preferredId = storage.getItem(activeKey)): BrowserProjectCatalog {
  const keys = new Set(storage.keys());
  const ids = [...keys].filter((key) => key.startsWith(namePrefix)).map((key) => key.slice(namePrefix.length));
  if (keys.has(WORKSPACE_DRAFT_STORAGE_KEY) && !ids.includes(previousId)) ids.push(previousId);
  const projects = ids.map((id) => ({ id, name: storage.getItem(namePrefix + id) ?? "Previous design", hasDraft: keys.has(projectDraftKey(id)) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const active = projects.find(({ id }) => id === preferredId) ?? projects[0] ?? null;
  return { projects, active };
}

export function isProjectListChange(key: string | null, oldValue: string | null, newValue: string | null): boolean {
  return key === null || key.startsWith(namePrefix) || ((key.startsWith(draftPrefix) || key === WORKSPACE_DRAFT_STORAGE_KEY) && (oldValue === null || newValue === null));
}

export function selectBrowserProject(storage: ProjectStorage, id: string): void {
  ensureBrowserProject(storage, id);
  storage.setItem(activeKey, id);
}

export function ensureBrowserProject(storage: ProjectStorage, id: string): void {
  if (storage.getItem(namePrefix + id) === null && !(id === previousId && storage.getItem(WORKSPACE_DRAFT_STORAGE_KEY) !== null)) {
    throw new Error("This project was deleted in another tab.");
  }
}

function projectName(name: string): string {
  if (!name.trim()) throw new Error("Enter a project name.");
  return name.trim();
}

export function createBrowserProject(storage: ProjectStorage, name: string): string {
  const id = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  storage.setItem(namePrefix + id, projectName(name));
  try { selectBrowserProject(storage, id); }
  catch (error) { storage.removeItem(namePrefix + id); throw error; }
  return id;
}

export function renameBrowserProject(storage: ProjectStorage, id: string, name: string): void {
  ensureBrowserProject(storage, id);
  storage.setItem(namePrefix + id, projectName(name));
}

export function resetBrowserProject(storage: ProjectStorage, id: string): void {
  ensureBrowserProject(storage, id);
  if (id === previousId && storage.getItem(namePrefix + id) === null) storage.setItem(namePrefix + id, "Previous design");
  storage.removeItem(projectDraftKey(id));
}

export function deleteBrowserProject(storage: ProjectStorage, id: string): void {
  storage.removeItem(projectDraftKey(id));
  storage.removeItem(namePrefix + id);
  if (storage.getItem(activeKey) === id) storage.removeItem(activeKey);
}
