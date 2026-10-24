import { evaluateUiPolicyEffect, getUiPolicyEffectContext, getUiPolicyEffectProjection } from "#src/domain/architecture/ui-policy-contract.js";
import { evaluateStatePolicyEffect, hasStatePolicyEvaluator } from "#src/domain/architecture/state-policy-contract.js";

export function evaluatePolicyEffect(effect, input) {
  return hasStatePolicyEvaluator(effect?.definitionId) ? evaluateStatePolicyEffect(effect, input) : evaluateUiPolicyEffect(effect, input);
}

export function getPolicyEffectProjection(id) {
  return hasStatePolicyEvaluator(id) ? { support: "spatial", reason: "The shared state responsibility evaluator resolves this target owner's contract; operation recognition and execution remain separate." }
    : getUiPolicyEffectProjection(id);
}

export function getPolicyEffectContext(effect, node) {
  const context = getUiPolicyEffectContext(effect, node);
  if (!hasStatePolicyEvaluator(effect.definitionId)) return context;
  return { ...context, inputs: context.inputs.map((input) => input.source === "state-contract"
    ? { ...input, status: "context-required" } : input) };
}
