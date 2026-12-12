import { compareArchitectureChange as compare, compareArchitectureTransitions as transitions } from "#src/features/changes/application/change-comparison.js";
import { compareArchitectureContracts } from "#src/features/changes/composition/decision-preview.js";
import { getArchitectureSeedPlan } from "#src/features/seed/composition/client-seed.js";

export function compareArchitectureTransitions(options) {
  return transitions(options, { getArchitectureSeedPlan, compareArchitectureContracts });
}

export function compareArchitectureChange(input) {
  return compare(input, { getArchitectureSeedPlan, compareArchitectureContracts });
}
