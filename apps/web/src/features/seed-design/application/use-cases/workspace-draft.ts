import type { SeedDesignState } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import type { RestoredRepositoryDraft } from "@web/features/seed-design/application/use-cases/repository-workspace.types.js";
import type { WorkspaceDraft, WorkspaceDraftRead, WorkspaceDraftStorage } from "@web/features/seed-design/application/use-cases/workspace-draft.types.js";
import { projectRepositoryDraft } from "@web/features/seed-design/domain/repository-draft.js";
import type { SeedDocument } from "@web/features/seed-design/domain/seed-document.types.js";

export const WORKSPACE_DRAFT_STORAGE_KEY = "repoatlas.structure.draft.v1";

export function parseWorkspaceDraft(serialized: string): WorkspaceDraft | null {
  try {
    const value: unknown = JSON.parse(serialized);
    if (!isRecord(value) || value.version !== 1 || typeof value.tabId !== "string" || typeof value.savedAt !== "string" ||
      !isSeedDocument(value.document) ||
      !isRepositoryDraft(value.repository)) return null;
    const configResult = projectRepositoryDraft(JSON.stringify(value.repository.config));
    const baselineResult = projectRepositoryDraft(JSON.stringify(value.repository.baseline));
    if (!configResult.config || !baselineResult.config) return null;
    return {
      version: 1,
      tabId: value.tabId,
      savedAt: value.savedAt,
      document: value.document,
      repository: value.repository,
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

function isRepositoryDraft(value: unknown): value is RestoredRepositoryDraft {
  if (!isRecord(value) || !isRecord(value.config) || !isRecord(value.baseline)) return false;
  return typeof value.text === "string" && nullableString(value.error) && nullableString(value.notice) && typeof value.selectedPath === "string";
}

export function readWorkspaceDraft(storage: WorkspaceDraftStorage): WorkspaceDraftRead {
  let serialized: string | null;
  try { serialized = storage.getItem(WORKSPACE_DRAFT_STORAGE_KEY); }
  catch (error) {
    return { draft: null, issue: "unavailable", message: error instanceof Error ? error.message : String(error), source: null };
  }
  if (serialized === null) return { draft: null, issue: null, message: null, source: null };

  const draft = parseWorkspaceDraft(serialized);
  return draft ? { draft, issue: null, message: null, source: serialized }
    : { draft: null, issue: "invalid", message: "The saved workspace is incomplete or could not be validated.", source: serialized };
}

export function createWorkspaceDraft(state: SeedDesignState, tabId: string): WorkspaceDraft {
  const repository = state.repository;
  return {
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
  };
}

export function saveWorkspaceDraft(storage: WorkspaceDraftStorage, draft: WorkspaceDraft): void {
  storage.setItem(WORKSPACE_DRAFT_STORAGE_KEY, JSON.stringify(draft));
}

export function removeWorkspaceDraft(storage: WorkspaceDraftStorage): void {
  storage.removeItem(WORKSPACE_DRAFT_STORAGE_KEY);
}
