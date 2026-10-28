import type { SeedDocument, SeedEdit, SeedProjection } from "@web/features/seed-design/domain/seed-document.types.js";

import type { ClientTestingOptions } from "@repoatlas/analyzer/architecture";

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
  setRootEnabled: (root: "packages", enabled: boolean) => void;
  setApplicationIdentity: (id: string) => void;
  setApplicationRoot: (root: string) => void;
  setClientTesting: (key: keyof ClientTestingOptions, value: string) => void;
  setClientTestingEnabled: (enabled: boolean) => void;
  clearSelectionNotice: () => void;
  reset: () => void;
}

export interface SeedDesignState {
  document: SeedDocument;
  projection: SeedProjection;
  lastChange: SeedDesignChange | null;
  actions: SeedDesignActions;
}

export interface SeedDesignChange {
  command: SeedEdit;
  owner: string;
  before: SeedProjection;
  after: SeedProjection;
}
