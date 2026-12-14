import type { ArchitectureChangeComparison, ArchitectureChangeObservation } from "#src/features/architecture/index.js";
import type { ChangeRequest } from "#src/features/changes/domain/change-capabilities.types.js";
import type { Contract } from "#src/features/changes/domain/change-comparison.types.js";
import type { LibraryIntegrationPlan } from "#src/features/changes/domain/change-plan.types.js";
import type { DomainArchitectureContractComparison } from "#src/features/changes/domain/decision-preview.types.js";

export interface Comparison<C extends DomainArchitectureContractComparison = DomainArchitectureContractComparison> extends Omit<ArchitectureChangeComparison<C>, "change" | "targetContract"> {
  observation: { -readonly [K in keyof ArchitectureChangeObservation]: ArchitectureChangeObservation[K] extends readonly (infer T)[] ? T[] : ArchitectureChangeObservation[K] };
  libraryIntegration?: LibraryIntegrationPlan;
  change: ChangeRequest;
  targetContract: Contract;
}
