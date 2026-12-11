import { authorRepositoryConfiguration, readRepositoryConfiguration } from "@monoatlas/analyzer/architecture";

import type { SeedDesignState } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { projectSeedDesign } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import type { RestoredRepositoryDraft } from "@web/features/seed-design/application/use-cases/repository-workspace.types.js";
import type { PersistedWorkspaceDraft, WorkspaceDraft, WorkspaceDraftRead, WorkspaceDraftStorage } from "@web/features/seed-design/application/use-cases/workspace-draft.types.js";
import type { SeedDocument } from "@web/features/seed-design/domain/seed-document.types.js";

export const WORKSPACE_DRAFT_STORAGE_KEY = "monoatlas.structure.draft.v1";

export function parseWorkspaceDraft(serialized: string): WorkspaceDraft | null {
  try {
    const value: unknown = JSON.parse(serialized);
    if (!isRecord(value) || value.version !== 1 || typeof value.tabId !== "string" || typeof value.savedAt !== "string" ||
      !isSeedDocument(value.document) ||
      !isRepositoryDraft(value.repository)) return null;
    const config = readRepositoryConfiguration(value.repository.config);
    const baseline = readRepositoryConfiguration(value.repository.baseline);
    projectSeedDesign(value.document);
    return {
      version: 1,
      tabId: value.tabId,
      savedAt: value.savedAt,
      document: value.document,
      repository: { ...value.repository, config, baseline },
    };
  } catch { return null; }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isSeedDocument(value: unknown): value is SeedDocument {
  if (!isRecord(value) || !Array.isArray(value.featureNames) || !value.featureNames.every((name) => typeof name === "string") ||
    typeof value.activeFeatureName !== "string" || !isRecord(value.configuration) || !isRecord(value.configuration.options) ||
    !isRecord(value.configuration.featureConfigurations) || !isRecord(value.selection) ||
    typeof value.selection.starters !== "boolean" || !Array.isArray(value.selection.excluded) || !Array.isArray(value.selection.examples) ||
    !nullableString(value.selectionNotice) || !isRecord(value.applications) || !isRecord(value.paths)) return false;
  return value.paths.packages === null || typeof value.paths.packages === "string";
}

function isRepositoryDraft(value: unknown): value is Record<string, unknown> & Omit<RestoredRepositoryDraft, "config" | "baseline"> & { config: unknown; baseline: unknown } {
  if (!isRecord(value) || !isRecord(value.config) || !isRecord(value.baseline)) return false;
  return typeof value.text === "string" && nullableString(value.error) && nullableString(value.notice) && typeof value.selectedPath === "string";
}

export function readWorkspaceDraft(storage: WorkspaceDraftStorage, key = WORKSPACE_DRAFT_STORAGE_KEY): WorkspaceDraftRead {
  let serialized: string | null;
  try { serialized = storage.getItem(key); }
  catch (error) {
    return { draft: null, issue: "unavailable", message: error instanceof Error ? error.message : String(error), source: null };
  }
  if (serialized === null) return { draft: null, issue: null, message: null, source: null };

  const draft = parseWorkspaceDraft(serialized);
  return draft ? { draft, issue: null, message: null, source: serialized }
    : { draft: null, issue: "invalid", message: "The saved workspace is incomplete or could not be validated.", source: serialized };
}

export function createWorkspaceDraft(state: SeedDesignState, tabId: string): PersistedWorkspaceDraft {
  const repository = state.repository;
  return authorWorkspaceDraft({
    version: 1,
    tabId,
    savedAt: new Date().toISOString(),
    document: state.document,
    repository: {
      config: repository.config,
      baseline: repository.baseline,
      text: repository.text,
      error: repository.error,
      notice: repository.notice,
      selectedPath: repository.selectedPath,
    },
  });
}

function authorWorkspaceDraft(draft: WorkspaceDraft | PersistedWorkspaceDraft): PersistedWorkspaceDraft {
  return { ...draft, repository: { ...draft.repository,
    config: authorRepositoryConfiguration(readRepositoryConfiguration(draft.repository.config)),
    baseline: authorRepositoryConfiguration(readRepositoryConfiguration(draft.repository.baseline)),
  } };
}

export function saveWorkspaceDraft(storage: WorkspaceDraftStorage, draft: WorkspaceDraft | PersistedWorkspaceDraft, key = WORKSPACE_DRAFT_STORAGE_KEY): string {
  const source = JSON.stringify(authorWorkspaceDraft(draft));
  storage.setItem(key, source);
  return source;
}

export function removeWorkspaceDraft(storage: WorkspaceDraftStorage, key = WORKSPACE_DRAFT_STORAGE_KEY): void {
  storage.removeItem(key);
}
