import {
  reconcileArchitectureDecision as implementReconcileArchitectureDecision,
} from "#src/features/architecture/index.js";
import type {
  DecisionPreviewInput, ArchitectureDecisionCandidate,
} from "#src/features/changes/domain/decision-preview.types.js";

export const reconcileArchitectureDecision: (input: DecisionPreviewInput) => ArchitectureDecisionCandidate = implementReconcileArchitectureDecision;
