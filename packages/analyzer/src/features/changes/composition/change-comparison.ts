import type {
  ArchitectureChangeComparison, ArchitectureContractChangeRequest,
} from "#src/features/architecture/index.js";
import {
  compareArchitectureChange as compare, compareArchitectureTransitions as transitions,
} from "#src/features/changes/application/change-comparison.js";
import { compareArchitectureContracts } from "#src/features/changes/composition/decision-preview.js";
import type { ArchitectureContractComparison } from "#src/features/changes/composition/decision-preview.types.js";
import { getArchitectureSeedPlan } from "#src/features/seed/index.js";

type PublicComparison = ArchitectureChangeComparison<ArchitectureContractComparison>;

export function compareArchitectureTransitions(options: Omit<Parameters<typeof transitions>[0], "before" | "after"> & { before: Readonly<Record<string, unknown>>; after: Readonly<Record<string, unknown>> }): readonly PublicComparison[] {
  return transitions(options as Parameters<typeof transitions>[0], { getArchitectureSeedPlan, compareArchitectureContracts }) as PublicComparison[];
}

export function compareArchitectureChange(input: Omit<Parameters<typeof compare>[0], "contract" | "change"> & { contract: Readonly<Record<string, unknown>>; change: ArchitectureContractChangeRequest }): PublicComparison {
  return compare(input as Parameters<typeof compare>[0], { getArchitectureSeedPlan, compareArchitectureContracts }) as PublicComparison;
}
