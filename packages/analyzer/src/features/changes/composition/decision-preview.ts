import { resolveArchitecturePolicyModel, resolveUiPolicies } from "#src/features/architecture/policies.js";
import { compareArchitectureContracts } from "#src/features/changes/application/compare-architecture-contracts.js";
import { previewArchitectureDecision } from "#src/features/changes/application/preview-architecture-decision.js";
import type { ArchitectureContractComparison, ArchitectureDecisionPreview } from "#src/features/changes/composition/decision-preview.types.js";
import type { ContractComparisonInput, DecisionPreviewInput } from "#src/features/changes/domain/decision-preview.types.js";
import { comparePolicyEffects } from "#src/features/changes/domain/policy-comparison.js";
import { resolveRuleApplications } from "#src/features/rules/applications.js";
import { compareRuleApplications } from "#src/features/rules/index.js";

/** Compose browser-safe readers; no provider or repository code is loaded. */
function composeArchitectureDecisionPreview(input: DecisionPreviewInput): ArchitectureDecisionPreview {
  return previewArchitectureDecision(input, { compareArchitectureContracts: composeArchitectureContractComparison }) as ArchitectureDecisionPreview;
}

/** The preview and repository plans compare the same resolved application model. */
function composeArchitectureContractComparison(input: ContractComparisonInput): ArchitectureContractComparison {
  return compareArchitectureContracts(input, { resolveRuleApplications, compareRuleApplications, resolveArchitecturePolicyModel, comparePolicyEffects, resolveUiPolicies }) as ArchitectureContractComparison;
}

export { composeArchitectureContractComparison as compareArchitectureContracts, composeArchitectureDecisionPreview as previewArchitectureDecision };
