import type { SeedConfiguration } from "@web/features/seed-design/domain/seed-configuration.types.js";

import type { Applications, ArchitectureInput, ClientTestingOptions, SeedProject } from "@monoatlas/analyzer/architecture";


export interface SeedDocument {
  featureNames: string[];
  activeFeatureName: string;
  configuration: SeedConfiguration;
  selection: {
    storage?: Array<NonNullable<SeedProject["design"]["selection"]["storage"]>[number]>;
    excluded: Array<SeedProject["design"]["selection"]["excluded"][number]>;
    examples: Array<SeedProject["design"]["selection"]["examples"][number]>;
    starters: boolean;
  };
  selectionNotice: string | null;
  applications: Applications;
  paths: { packages: string | null };
  layers?: Record<string, string>;
}

export interface SeedProjection {
  /** Private editor projection. Persisted/exported seed designs use project.design's v2 shape. */
  design: {
    architecture: ArchitectureInput & {
      layers?: Record<string, string>;
      extensions: NonNullable<ArchitectureInput["extensions"]>;
      features: Record<string, NonNullable<ArchitectureInput["features"]>[string] & { decisions: Record<string, string> }>;
    };
    featureNames: string[];
    applications: Applications;
    paths: { source: string; features: string; tests: string; packages: string | null };
    selection: SeedProject["design"]["selection"];
  };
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
  | { type: "storage"; owner: string; included: boolean }
  | { type: "root"; root: "packages"; enabled: boolean }
  | { type: "application-identity"; id: string }
  | { type: "application-root"; root: string }
  | { type: "client-testing"; key: keyof ClientTestingOptions; value: string }
  | { type: "client-testing-enabled"; enabled: boolean }
  | { type: "dismiss-notice" }
  | { type: "reset" };
