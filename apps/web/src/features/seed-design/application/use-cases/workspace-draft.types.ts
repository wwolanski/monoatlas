import type { RestoredRepositoryDraft } from "@web/features/seed-design/application/use-cases/repository-workspace.types.js";
import type { SeedDocument } from "@web/features/seed-design/domain/seed-document.types.js";

import type { AuthoredRepositoryConfig, AuthoredRepositoryConfigV4 } from "@monoatlas/analyzer/architecture";

export interface WorkspaceDraft {
  version: 1;
  tabId: string;
  savedAt: string;
  document: SeedDocument;
  repository: RestoredRepositoryDraft;
}

export interface PersistedWorkspaceDraft extends Omit<WorkspaceDraft, "repository"> {
  repository: Omit<RestoredRepositoryDraft, "config" | "baseline" | "authoredConfig"> & {
    config: AuthoredRepositoryConfig | AuthoredRepositoryConfigV4;
    baseline: AuthoredRepositoryConfig;
  };
}

export interface WorkspaceDraftRead {
  draft: WorkspaceDraft | null;
  issue: "unavailable" | "invalid" | null;
  message: string | null;
  source: string | null;
}

/** Storage capability supplied by the workspace infrastructure adapter. */
export interface WorkspaceDraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
