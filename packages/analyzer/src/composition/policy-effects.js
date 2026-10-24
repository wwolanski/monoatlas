import { architectureDecisionCatalog } from "#src/domain/architecture/decisions.js";
import { describePolicyEffect, resolvePolicyEffectMetadata } from "#src/domain/architecture/policy-effect-metadata.js";
import { validatePolicyEffectDefinitions } from "#src/domain/architecture/policy-effect-definitions.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";
import { normalizeRuleArchitectureMapping } from "#src/domain/rules/registry/define-message.js";
import { resolvePolicyModel } from "#src/domain/architecture/policy-model.js";
import { getUiPolicyEffectProjection } from "#src/domain/architecture/ui-policy-contract.js";

export { getArchitecturePolicyProjection, getArchitecturePolicyInspection, explainArchitectureControl } from "#src/domain/architecture/policy-projection.js";
export { comparePolicyEffects } from "#src/domain/architecture/policy-comparison.js";

export function resolveArchitecturePolicyModel(options) {
  return resolvePolicyModel(architectureDecisionCatalog, options);
}

/** The join belongs to composition, keeping both domain owners independent. */
export function validatePolicyEffectRegistry(catalog = architectureDecisionCatalog, registry = lintMessageRegistry) {
  const rules = new Map();
  for (const category of Object.values(registry)) for (const definition of Object.values(category)) {
    if (rules.has(definition.code)) throw new TypeError(`Duplicate rule ID ${definition.code}`);
    rules.set(definition.code, definition);
  }
  const { definitions } = validatePolicyEffectDefinitions(catalog, { ruleIds: [...rules.keys()] });
  for (const definition of rules.values()) {
    const descriptor = definition.configuration?.architecture;
    if (!descriptor) throw new TypeError(`Rule ${definition.code} must declare architecture metadata support`);
    normalizeRuleArchitectureMapping(descriptor);
    for (const id of descriptor.effects) {
      const effect = definitions.find((candidate) => candidate.id === id);
      if (!effect) throw new TypeError(`Rule ${definition.code} references unknown effect ${id}`);
      if (!effect.checks.some(({ rule }) => rule === definition.code)) throw new TypeError(`Effect ${id} does not reference rule ${definition.code}`);
    }
  }
  for (const effect of definitions) for (const { rule } of effect.checks) {
    const descriptor = rules.get(rule).configuration.architecture;
    if (descriptor.status !== "declared" || !descriptor.effects.includes(effect.id)) throw new TypeError(`Rule ${rule} does not declare effect ${effect.id}`);
  }
  return catalog.policyEffects;
}

validatePolicyEffectRegistry();

export function getPolicyEffectMetadata(references = []) {
  return resolvePolicyEffectMetadata(architectureDecisionCatalog, references);
}

export function getRuleArchitectureMetadata(ruleId) {
  const requested = typeof ruleId === "string" ? ruleId.trim().toUpperCase() : "";
  const rule = Object.values(lintMessageRegistry).flatMap(Object.values).find(({ code }) => code === requested);
  if (!rule) throw new TypeError(`Unknown rule ${ruleId}`);
  const descriptor = rule.configuration.architecture;
  const effects = descriptor.effects.map((id) => ({
    ...describePolicyEffect(architectureDecisionCatalog,
      architectureDecisionCatalog.policyEffects.definitions.find((definition) => definition.id === id)),
    projection: getUiPolicyEffectProjection(id),
  }));
  const supported = effects.length > 0 && effects.every(({ projection }) => projection.support === "spatial");
  return {
    apiVersion: "repoatlas.rule-architecture-metadata/v3", ruleId: rule.code,
    status: descriptor.status, reason: descriptor.reason,
    projection: supported
      ? { support: "spatial", reason: "UI pilot effects use the shared responsibility evaluator; recognition conditions and execution are separate." }
      : { support: "unsupported", reason: effects.length ? "At least one referenced effect has no spatial evaluator; inspect each effect's support and reason." : descriptor.reason },
    effects,
  };
}
