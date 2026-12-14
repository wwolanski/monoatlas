import type { DomainArchitectureContractComparison, DomainArchitectureDecisionPreview } from "#src/features/changes/domain/decision-preview.types.js";
import type { RuleApplication, RuleApplicationComparison } from "#src/features/rules/index.js";

export type ArchitectureContractComparison = DomainArchitectureContractComparison<RuleApplication, RuleApplicationComparison>;

export type ArchitectureDecisionPreview = DomainArchitectureDecisionPreview<RuleApplication, RuleApplicationComparison>;
