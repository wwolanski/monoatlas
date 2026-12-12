import type { WorkspaceDraftStorage } from "@explorer/features/seed-design/application/use-cases/workspace-draft.types.js";

export interface ProjectStorage extends WorkspaceDraftStorage {
  keys(): string[];
}

interface BrowserProject {
  id: string;
  name: string;
  hasDraft: boolean;
}

export interface BrowserProjectCatalog {
  projects: BrowserProject[];
  active: BrowserProject | null;
}
