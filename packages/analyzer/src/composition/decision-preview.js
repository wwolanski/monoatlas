import { previewArchitectureDecision as preview } from "#src/application/changes/preview-architecture-decision.js";
import { comparePolicyEffects, resolveArchitecturePolicyModel } from "#src/composition/policy-effects.js";
import { resolveRuleApplications, compareRuleApplications } from "#src/composition/rule-applications.js";

/** Compose browser-safe readers; no provider or repository code is loaded. */
export function previewArchitectureDecision(input) {
  return preview(input, { resolveRuleApplications, compareRuleApplications, resolveArchitecturePolicyModel, comparePolicyEffects });
}
