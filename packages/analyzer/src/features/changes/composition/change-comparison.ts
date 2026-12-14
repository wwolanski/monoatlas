import type {
  ArchitectureChangeComparison, ArchitectureContractChangeRequest,
} from "#src/features/architecture/index.js";
import {
  compareArchitectureChange, compareArchitectureTransitions,
} from "#src/features/changes/application/change-comparison.js";
import { compareArchitectureContracts } from "#src/features/changes/composition/decision-preview.js";
import type { ArchitectureContractComparison } from "#src/features/changes/composition/decision-preview.types.js";
import { getArchitectureSeedPlan } from "#src/features/seed/index.js";

type PublicComparison = ArchitectureChangeComparison<ArchitectureContractComparison>;

function composeArchitectureTransitions(options: Omit<Parameters<typeof compareArchitectureTransitions>[0], "before" | "after"> & { before: Readonly<Record<string, unknown>>; after: Readonly<Record<string, unknown>> }): readonly PublicComparison[] {
  return compareArchitectureTransitions(options as Parameters<typeof compareArchitectureTransitions>[0], { getArchitectureSeedPlan, compareArchitectureContracts }) as PublicComparison[];
}

function composeArchitectureChange(input: Omit<Parameters<typeof compareArchitectureChange>[0], "contract" | "change"> & { contract: Readonly<Record<string, unknown>>; change: ArchitectureContractChangeRequest }): PublicComparison {
  return compareArchitectureChange(input as Parameters<typeof compareArchitectureChange>[0], { getArchitectureSeedPlan, compareArchitectureContracts }) as PublicComparison;
}

export { composeArchitectureChange as compareArchitectureChange, composeArchitectureTransitions as compareArchitectureTransitions };
