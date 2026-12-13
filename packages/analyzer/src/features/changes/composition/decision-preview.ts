import { resolveArchitecturePolicyModel } from "#src/features/architecture/policies.js";
import { compareArchitectureContracts as compare } from "#src/features/changes/application/compare-architecture-contracts.js";
import { previewArchitectureDecision as preview } from "#src/features/changes/application/preview-architecture-decision.js";
import type { ArchitectureContractComparison, ArchitectureDecisionPreview } from "#src/features/changes/composition/decision-preview.types.js";
import type { ContractComparisonInput, DecisionPreviewInput } from "#src/features/changes/domain/decision-preview.types.js";
import { comparePolicyEffects } from "#src/features/changes/domain/policy-comparison.js";
import { resolveRuleApplications } from "#src/features/rules/applications.js";
import { compareRuleApplications } from "#src/features/rules/index.js";

/** Compose browser-safe readers; no provider or repository code is loaded. */
export function previewArchitectureDecision(input: DecisionPreviewInput): ArchitectureDecisionPreview {
  return preview(input, { compareArchitectureContracts }) as ArchitectureDecisionPreview;
}

/** The preview and repository plans compare the same resolved application model. */
export function compareArchitectureContracts(input: ContractComparisonInput): ArchitectureContractComparison {
  return compare(input, { resolveRuleApplications, compareRuleApplications, resolveArchitecturePolicyModel, comparePolicyEffects }) as ArchitectureContractComparison;
}
