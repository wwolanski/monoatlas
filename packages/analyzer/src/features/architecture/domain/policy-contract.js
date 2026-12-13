import { evaluateBackendPolicyEffect, getBackendPolicyEffectProjection, isBackendPolicyEffect } from "#src/features/architecture/domain/backend-policy-contract.js";
import { evaluateCorePolicyEffect, getCorePolicyEffectProjection, hasCorePolicyEvaluator } from "#src/features/architecture/domain/core-boundary-contract.js";
import { evaluateExplicitPortDependencyEffect, getExplicitPortPolicyProjection, hasExplicitPortPolicyEvaluator } from "#src/features/architecture/domain/explicit-port-contract.js";
import { evaluatePortAdapterEffect, getPortAdapterPolicyProjection, hasPortAdapterPolicyEvaluator } from "#src/features/architecture/domain/port-adapter-contract.js";
import { evaluateStatePolicyEffect, hasStatePolicyEvaluator } from "#src/features/architecture/domain/state-policy-contract.js";
import { evaluateStylePolicyProjection, getStylePolicyProjection, isStylePolicyEffect, isStylePolicyEffectId } from "#src/features/architecture/domain/style-policy-projection.js";
import { evaluateUiPolicyEffect, getUiPolicyEffectContext, getUiPolicyEffectProjection } from "#src/features/architecture/domain/ui-policy-contract.js";

/** @returns {import("#src/features/architecture/domain/model.js").PolicyEffectEvaluation} */
export function evaluatePolicyEffect(effect, input) {
  if (isBackendPolicyEffect(effect?.definitionId)) return evaluateBackendPolicyEffect(effect, input);
  if (isStylePolicyEffect(effect)) return evaluateStylePolicyProjection(effect, input);
  if (hasPortAdapterPolicyEvaluator(effect?.definitionId)) return evaluatePortAdapterEffect(effect, input);
  if (hasExplicitPortPolicyEvaluator(effect?.definitionId)) return evaluateExplicitPortDependencyEffect(effect, input);
  if (hasCorePolicyEvaluator(effect?.definitionId)) return evaluateCorePolicyEffect(effect, input);
  return hasStatePolicyEvaluator(effect?.definitionId) ? evaluateStatePolicyEffect(effect, input) : evaluateUiPolicyEffect(effect, input);
}

export function getPolicyEffectProjection(id) {
  if (isBackendPolicyEffect(id)) return getBackendPolicyEffectProjection(id);
  if (isStylePolicyEffectId(id)) return getStylePolicyProjection();
  if (hasPortAdapterPolicyEvaluator(id)) return getPortAdapterPolicyProjection(id);
  if (hasExplicitPortPolicyEvaluator(id)) return getExplicitPortPolicyProjection(id);
  if (hasCorePolicyEvaluator(id)) return getCorePolicyEffectProjection(id);
  return hasStatePolicyEvaluator(id) ? { support: "spatial", reason: "The shared state responsibility evaluator resolves this target owner's contract; operation recognition and execution remain separate." }
    : getUiPolicyEffectProjection(id);
}

export function getPolicyEffectContext(effect, node) {
  const context = getUiPolicyEffectContext(effect, node);
  if (!hasStatePolicyEvaluator(effect.definitionId)) return context;
  return { ...context, inputs: context.inputs.map((input) => input.source === "state-contract"
    ? { ...input, status: "context-required" } : input) };
}
