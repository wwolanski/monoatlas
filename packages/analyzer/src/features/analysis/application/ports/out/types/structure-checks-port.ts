import type { ConsumerRole } from "#src/features/analysis/domain/test-only-public-export.types.js";
import type { ArchitectureInput, ExplicitArchitecture, ReferenceArchitecturePaths } from "#src/features/architecture/index.js";

export interface ReferenceSettings {
  root?: string;
  architecture?: ArchitectureInput | ExplicitArchitecture | null;
  paths?: ReferenceArchitecturePaths;
  testing?: object;
  rules?: object;
  ignores?: readonly string[];
}

export interface ObservedConsumers {
  entries: readonly { filename: string; feature: string }[];
  edges: readonly { path: string; target: string; names?: readonly string[] | null; role: ConsumerRole }[];
}
