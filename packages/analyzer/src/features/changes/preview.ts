export { compareArchitectureChange, compareArchitectureTransitions } from "#src/features/changes/composition/change-comparison.js";
export { previewArchitectureDecision } from "#src/features/changes/composition/decision-preview.js";
export type { ArchitectureContractComparison, ArchitectureDecisionPreview } from "#src/features/changes/composition/decision-preview.types.js";
export type {
  ArchitectureDecisionCandidate,
  DecisionConfigurationChange, DecisionPreviewConflict, DecisionPreviewInput,
} from "#src/features/changes/domain/decision-preview.types.js";
export {
  reconcileArchitectureDecision,
} from "#src/features/changes/composition/preview-public-contract.js";
