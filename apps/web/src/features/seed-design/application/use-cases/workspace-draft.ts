import { authorRepositoryConfiguration, isArchitectureDefaultsConfig, readRepositoryConfiguration } from "@monoatlas/analyzer/architecture";

import type { SeedDesignState } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { projectSeedDesign } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import type { RestoredRepositoryDraft } from "@web/features/seed-design/application/use-cases/repository-workspace.types.js";
import type { PersistedWorkspaceDraft, WorkspaceDraft, WorkspaceDraftRead, WorkspaceDraftStorage } from "@web/features/seed-design/application/use-cases/workspace-draft.types.js";
import type { SeedDocument } from "@web/features/seed-design/domain/seed-document.types.js";

export const WORKSPACE_DRAFT_STORAGE_KEY = "monoatlas.explorer.structure.draft.v1";

// Early v1 drafts stored the projected client profile before layout was a decision.
// Upgrade only the decoded draft. Normal repository imports still require a complete profile.
function upgradeClientLayouts(config: unknown): boolean {
  if (!isRecord(config) || "architectureVersion" in config || !isRecord(config.applications)) return false;
  let changed = false;
  for (const app of Object.values(config.applications)) {
    if (!isRecord(app) || !isRecord(app.profile) || app.profile.id !== "react-client") continue;
    const client = app.architecture;
    if (!isRecord(client) || client.profile !== "feature-layered" || !isRecord(client.features) ||
      !isRecord(client.decisions) || "transport" in client.decisions) continue;
    const layout = "ports-and-adapters-layout";
    for (const scope of [client, ...Object.values(client.features)]) {
      if (!isRecord(scope) || !isRecord(scope.decisions) || !isRecord(scope.extensions) || Object.hasOwn(scope.decisions, layout)) continue;
      const enabled = scope.extensions["ports-and-adapters"];
      if (typeof enabled !== "boolean") continue;
      scope.decisions[layout] = enabled ? client.decisions[layout] ?? "flat" : null;
      changed = true;
    }
  }
  return changed;
}

export function parseWorkspaceDraft(serialized: string): WorkspaceDraft | null {
  try {
    const value: unknown = JSON.parse(serialized);
    if (!isRecord(value) || value.version !== 1 || typeof value.tabId !== "string" || typeof value.savedAt !== "string" ||
      !isSeedDocument(value.document) ||
      !isRepositoryDraft(value.repository)) return null;
    const repository = value.repository;
    const matchesConfig = repository.error === null && repository.text === JSON.stringify(repository.config, null, 2);
    const upgraded = upgradeClientLayouts(repository.config);
    upgradeClientLayouts(repository.baseline);
    const config = readRepositoryConfiguration(repository.config);
    const text = upgraded && matchesConfig ? JSON.stringify(authorRepositoryConfiguration(config), null, 2) : repository.text;
    const baseline = readRepositoryConfiguration(repository.baseline);
    projectSeedDesign(value.document);
    return {
      version: 1,
      tabId: value.tabId,
      savedAt: value.savedAt,
      document: value.document,
      repository: { ...repository, config, baseline, text,
        authoredConfig: isArchitectureDefaultsConfig(repository.config) ? structuredClone(repository.config) : undefined },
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
    typeof value.selection.starters !== "boolean" || (value.selection.storage !== undefined && (!Array.isArray(value.selection.storage) ||
      !value.selection.storage.every((item) => isRecord(item) && typeof item.owner === "string" && typeof item.enabled === "boolean"))) ||
    !Array.isArray(value.selection.excluded) || !Array.isArray(value.selection.examples) ||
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
      authoredConfig: repository.authoredConfig,
      baseline: repository.baseline,
      text: repository.text,
      error: repository.error,
      notice: repository.notice,
      selectedPath: repository.selectedPath,
    },
  });
}

function authorWorkspaceDraft(draft: WorkspaceDraft | PersistedWorkspaceDraft): PersistedWorkspaceDraft {
  const repository = draft.repository;
  const { config, baseline, text, error, notice, selectedPath } = repository;
  const authored = isArchitectureDefaultsConfig(config) ? config : "authoredConfig" in repository ? repository.authoredConfig : undefined;
  if (authored) readRepositoryConfiguration(authored);
  return { ...draft, repository: { text, error, notice, selectedPath,
    config: authored ?? authorRepositoryConfiguration(readRepositoryConfiguration(config)),
    baseline: authorRepositoryConfiguration(readRepositoryConfiguration(baseline)),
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
