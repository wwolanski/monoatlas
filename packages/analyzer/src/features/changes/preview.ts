export { compareArchitectureChange, compareArchitectureTransitions } from "#src/features/changes/composition/change-comparison.js";
export { previewArchitectureDecision, type ArchitectureContractComparison, type ArchitectureDecisionPreview } from "#src/features/changes/composition/decision-preview.js";
export type {
  ArchitectureDecisionCandidate,
  DecisionConfigurationChange, DecisionPreviewConflict, DecisionPreviewInput,
} from "#src/features/changes/domain/decision-preview.js";
export {
  reconcileArchitectureDecision,
} from "#src/features/changes/composition/preview-public-contract.js";
