import type { ArchitectureContractComparison as ContractComparison, ArchitectureDecisionPreview as DecisionPreview } from "#src/features/changes/domain/decision-preview.types.js";
import type { RuleApplication, RuleApplicationComparison } from "#src/features/rules/index.js";

export type ArchitectureContractComparison = ContractComparison<RuleApplication, RuleApplicationComparison>;

export type ArchitectureDecisionPreview = DecisionPreview<RuleApplication, RuleApplicationComparison>;
