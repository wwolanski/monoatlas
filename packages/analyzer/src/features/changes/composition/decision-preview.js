import { resolveArchitecturePolicyModel } from "#src/features/architecture/composition/policy-effects.js";
import { compareArchitectureContracts as compare } from "#src/features/changes/application/compare-architecture-contracts.js";
import { previewArchitectureDecision as preview } from "#src/features/changes/application/preview-architecture-decision.js";
import { comparePolicyEffects } from "#src/features/changes/domain/policy-comparison.js";
import { resolveRuleApplications } from "#src/features/rules/composition/rule-applications.js";
import { compareRuleApplications } from "#src/features/rules/domain/rule-applications.js";

/** Compose browser-safe readers; no provider or repository code is loaded. */
export function previewArchitectureDecision(input) {
  return preview(input, { compareArchitectureContracts });
}

/** The preview and repository plans compare the same resolved application model. */
export function compareArchitectureContracts(input) {
  return compare(input, { resolveRuleApplications, compareRuleApplications, resolveArchitecturePolicyModel, comparePolicyEffects });
}
