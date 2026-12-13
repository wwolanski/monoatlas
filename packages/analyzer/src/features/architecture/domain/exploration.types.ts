import type { ArchitectureInput, DecisionReferenceArchitecture, ArchitectureReferenceNode } from "#src/features/architecture/domain/model.types.js";

export interface ArchitectureExploration {
  readonly featureName: string;
  readonly architecture: ArchitectureInput;
  readonly reference: DecisionReferenceArchitecture;
  readonly controls: readonly {
    id: string; scope: string; label: string; description: string; enabled: boolean; requires: readonly string[];
  }[];
  readonly choices: readonly {
    id: string; scope: string; label: string; description: string; group: string; value: string; current: string; requires: readonly string[];
    options: readonly { value: string; label: string; description: string; requirements: readonly string[]; dependents: readonly string[] }[];
  }[];
  readonly locations: readonly {
    node: ArchitectureReferenceNode; decisions: readonly string[]; reviews: readonly { id: string; label: string; description: string }[];
  }[];
}

export type ExplorationRequest = { kind: "extension"; id: string; value: boolean } | { kind: "decision"; id: string; value: string };
