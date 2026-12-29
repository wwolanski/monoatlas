import type { SeedDocument, SeedEdit, SeedProjection } from "@web/features/seed-design/domain/seed-document.types.js";

import type { ArchitectureChoiceEdit, AuthoredRepositoryConfigV4, ClientTestingOptions, RepositoryModelConfig, RepositoryModelInspection, RepositoryModelReference, RepositorySeedProject } from "@monoatlas/analyzer/architecture";

export interface SeedDesignActions {
  setActiveFeatureName: (name: string) => void;
  addFeature: (name: string) => void;
  removeFeature: (name: string) => void;
  renameFeature: (oldName: string, name: string) => void;
  updateDecision: (id: string, value: string) => void;
  updateExtension: (id: string, enabled: boolean, owner?: string) => void;
  updatePreset: (module: string, preset: string | null, version?: number) => void;
  applySeedPreset: (id: string) => void;
  toggleExcluded: (nodeId: string, owner: string, excluded: boolean) => void;
  toggleExample: (id: string, owner: string, included: boolean) => void;
  setStartersIncluded: (included: boolean) => void;
  setFeatureStorageIncluded: (owner: string, included: boolean) => void;
  setRootEnabled: (root: "packages", enabled: boolean) => void;
  setApplicationIdentity: (id: string) => void;
  setApplicationRoot: (root: string) => void;
  setClientTesting: (key: keyof ClientTestingOptions, value: string) => void;
  setClientTestingEnabled: (enabled: boolean) => void;
  clearSelectionNotice: () => void;
  reset: () => void;
}

export type DesignSnapshot = Pick<SeedDesignState, "document" | "projection" | "repository" | "lastChange">;

export interface SeedDesignState {
  history: readonly DesignSnapshot[];
  undo: () => void;
  document: SeedDocument;
  projection: SeedProjection;
  lastChange: SeedDesignChange | null;
  actions: SeedDesignActions;
  repository: RepositoryEditorState;
  repositoryActions: RepositoryEditorActions;
}

export interface RepositoryEditorState {
  config: RepositoryModelConfig;
  authoredConfig?: AuthoredRepositoryConfigV4;
  baseline: RepositoryModelConfig;
  reference: RepositoryModelReference;
  inspection: RepositoryModelInspection;
  text: string;
  error: string | null;
  notice: string | null;
  selectedPath: string;
  activeApplicationId: string | null;
  clientEditable: boolean;
  seedProject: RepositorySeedProject | null;
  seedError: string | null;
}

export type ClientSeedEdit = Extract<SeedEdit, { type: "seed-preset" | "example" | "exclude" | "starters" | "storage" }>;

export interface RepositoryEditorActions {
  editArchitectureChoice: (request: ArchitectureChoiceEdit) => string | null;
  editClientSeed: (applicationId: string, command: ClientSeedEdit) => string | null;
  selectPath: (path: string) => void;
  edit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig, selectedPath?: string) => string | null;
  replaceText: (text: string) => void;
  importText: (text: string) => void;
}

export interface SeedDesignChange {
  command: SeedEdit;
  owner: string;
  before: SeedProjection;
  after: SeedProjection;
}
