import type { SeedConfiguration } from "@web/features/seed-design/domain/seed-configuration.types.js";

import type { Applications, ClientTestingOptions, SeedDesign, SeedProject } from "@repoatlas/analyzer/architecture";


export interface SeedDocument {
  featureNames: string[];
  activeFeatureName: string;
  configuration: SeedConfiguration;
  selection: {
    excluded: Array<SeedDesign["selection"]["excluded"][number]>;
    examples: Array<SeedDesign["selection"]["examples"][number]>;
    starters: boolean;
  };
  selectionNotice: string | null;
  applications: Applications;
  paths: { packages: string | null };
  layers?: Record<string, string>;
}

export interface SeedProjection {
  design: SeedDesign;
  project: SeedProject;
  error: string | null;
}

export type SeedEdit =
  | { type: "select-feature"; name: string }
  | { type: "add-feature"; name: string }
  | { type: "remove-feature"; name: string }
  | { type: "rename-feature"; oldName: string; name: string }
  | { type: "decision"; id: string; value: string }
  | { type: "extension"; id: string; enabled: boolean; owner?: string }
  | { type: "preset"; module: string; preset: string | null; version: number }
  | { type: "seed-preset"; id: string }
  | { type: "exclude"; nodeId: string; owner: string; excluded: boolean }
  | { type: "example"; id: string; owner: string; included: boolean }
  | { type: "starters"; included: boolean }
  | { type: "root"; root: "packages"; enabled: boolean }
  | { type: "application-identity"; id: string }
  | { type: "application-root"; root: string }
  | { type: "client-testing"; key: keyof ClientTestingOptions; value: string }
  | { type: "client-testing-enabled"; enabled: boolean }
  | { type: "dismiss-notice" }
  | { type: "reset" };
