import { compareArchitectureContracts as compare } from "#src/application/changes/compare-architecture-contracts.js";
import { previewArchitectureDecision as preview } from "#src/application/changes/preview-architecture-decision.js";
import { comparePolicyEffects, resolveArchitecturePolicyModel } from "#src/composition/policy-effects.js";
import { resolveRuleApplications, compareRuleApplications } from "#src/composition/rule-applications.js";

/** Compose browser-safe readers; no provider or repository code is loaded. */
export function previewArchitectureDecision(input) {
  return preview(input, { compareArchitectureContracts });
}

/** The preview and repository plans compare the same resolved application model. */
export function compareArchitectureContracts(input) {
  return compare(input, { resolveRuleApplications, compareRuleApplications, resolveArchitecturePolicyModel, comparePolicyEffects });
}
