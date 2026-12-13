import type { PolicyModelBoundary } from "#src/features/architecture/domain/model.types.js";

export interface StateDependency {
  name: string;
  package?: string | null;
  node?: PolicyModelBoundary | null;
  transparentReexport?: boolean;
  file?: string | null;
}
