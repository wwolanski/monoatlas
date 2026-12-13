import rawCatalog from "#src/features/architecture/domain/decision-catalog.json" with { type: "json" };
import rawSkeleton from "#src/features/architecture/domain/decision-skeleton.json" with { type: "json" };
import type { ArchitectureDecisionCatalog, ArchitectureNodeContribution } from "#src/features/architecture/domain/model.types.js";

// JSON imports widen literal fields. The decisions entry validates the catalog
// at initialization. Validators use these raw bindings to avoid a module cycle.
const catalogData: { version: number; policyEffects: { definitions: readonly object[] } } = rawCatalog;
export const catalog = catalogData as ArchitectureDecisionCatalog;
export const skeleton = rawSkeleton as ArchitectureNodeContribution[];
