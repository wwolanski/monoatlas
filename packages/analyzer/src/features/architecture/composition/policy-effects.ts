import { getHttpRuntimeRuleOption, validateHttpRuntimeOptionRegistry } from "#src/features/architecture/composition/http-runtime-options.js";
import { architectureDecisionCatalog } from "#src/features/architecture/domain/decisions.js";
import type {
  ArchitectureDecisionCatalog, ArchitecturePolicyModel, ArchitectureReferenceNode,
  DecisionReferenceArchitecture, PolicyEffectCatalog, PolicyEffectMetadata, PolicyEffectDefinition, RuleArchitectureMetadata
} from "#src/features/architecture/domain/model.types.js";
import { getPolicyEffectProjection } from "#src/features/architecture/domain/policy-contract.js";
import { validatePolicyEffectDefinitions } from "#src/features/architecture/domain/policy-effect-definitions.js";
import { describePolicyEffect, resolvePolicyEffectMetadata } from "#src/features/architecture/domain/policy-effect-metadata.js";
import { resolvePolicyModel } from "#src/features/architecture/domain/policy-model.js";
import { uiPresentationPolicyEffects, uiPresentationPolicyEffectsById } from "#src/features/architecture/domain/ui-presentation-policy-effects.js";
import { lintMessageRegistry, normalizeRuleArchitectureMapping } from "#src/features/rules/index.js";

type Registry = Record<string, Record<string, (typeof lintMessageRegistry)["architecture"][string]>>;

export function resolveArchitecturePolicyModel(options?: { references?: readonly DecisionReferenceArchitecture[]; nodes?: readonly ArchitectureReferenceNode[] }): ArchitecturePolicyModel {
  return resolvePolicyModel(architectureDecisionCatalog, options);
}

function validateRuleEffectMappings(catalog: ArchitectureDecisionCatalog, registry: Registry, definitions: readonly PolicyEffectDefinition[], { complete = true } = {}) {
  const rules = new Map<string, (typeof lintMessageRegistry)["architecture"][string]>();
  for (const category of Object.values(registry)) for (const definition of Object.values(category)) {
    if (rules.has(definition.code)) throw new TypeError(`Duplicate rule ID ${definition.code}`);
    rules.set(definition.code, definition);
  }
  for (const definition of rules.values()) {
    const descriptor = definition.configuration?.architecture;
    if (!descriptor) throw new TypeError(`Rule ${definition.code} must declare architecture metadata support`);
    normalizeRuleArchitectureMapping(descriptor);
    for (const id of descriptor.effects) {
      const ownerEffect = uiPresentationPolicyEffectsById.get(id);
      if (ownerEffect) {
        if (ownerEffect.rule !== definition.code) throw new TypeError(`Owner policy effect ${id} does not reference rule ${definition.code}`);
        continue;
      }
      const effect = definitions.find((candidate) => candidate.id === id);
      if (!effect) throw new TypeError(`Rule ${definition.code} references unknown effect ${id}`);
      if (!effect.checks.some(({ rule }) => rule === definition.code)) throw new TypeError(`Effect ${id} does not reference rule ${definition.code}`);
    }
  }
  for (const effect of definitions) for (const { rule } of effect.checks) {
    const definition = rules.get(rule);
    if (!definition) {
      if (complete) throw new TypeError(`Unknown rule ${rule}`);
      continue;
    }
    const descriptor = definition.configuration.architecture;
    if (descriptor.status !== "declared" || !descriptor.effects.includes(effect.id)) throw new TypeError(`Rule ${rule} does not declare effect ${effect.id}`);
  }
  for (const effect of uiPresentationPolicyEffects) {
    const definition = rules.get(effect.rule);
    if (!definition) {
      if (complete) throw new TypeError(`Unknown owner policy rule ${effect.rule}`);
      continue;
    }
    const descriptor = definition.configuration.architecture;
    if (descriptor.status !== "declared" || !descriptor.effects.includes(effect.id)) throw new TypeError(`Rule ${effect.rule} does not declare owner policy effect ${effect.id}`);
  }
  return catalog.policyEffects;
}

/** The join belongs to composition, keeping both domain owners independent. */
export function validatePolicyEffectRegistry(catalog = architectureDecisionCatalog, registry: Registry = lintMessageRegistry): PolicyEffectCatalog {
  const { definitions } = validatePolicyEffectDefinitions(catalog, { ruleIds: Object.values(registry).flatMap((category) => Object.values(category).map(({ code }) => code)) });
  if (registry === lintMessageRegistry) validateHttpRuntimeOptionRegistry(registry);
  return validateRuleEffectMappings(catalog, registry, definitions);
}

/** Partial registries remain useful to internal previews; validate each mapping they include. */
export function validatePartialPolicyEffectRegistry(registry: Registry): PolicyEffectCatalog {
  return validateRuleEffectMappings(architectureDecisionCatalog, registry, architectureDecisionCatalog.policyEffects.definitions, { complete: false });
}

validatePolicyEffectRegistry();

export function getPolicyEffectMetadata(references: readonly DecisionReferenceArchitecture[] = []): PolicyEffectMetadata {
  return resolvePolicyEffectMetadata(architectureDecisionCatalog, references);
}

export function getRuleArchitectureMetadata(ruleId: string): RuleArchitectureMetadata {
  const requested = typeof ruleId === "string" ? ruleId.trim().toUpperCase() : "";
  const rule = Object.values(lintMessageRegistry).flatMap((category) => Object.values(category)).find(({ code }) => code === requested);
  if (!rule) throw new TypeError(`Unknown rule ${ruleId}`);
  const descriptor = rule.configuration.architecture;
  const effects = descriptor.effects.map((id) => ({
    ...(uiPresentationPolicyEffectsById.has(id)
      ? describePolicyEffect(architectureDecisionCatalog, uiPresentationPolicyEffectsById.get(id)!)
      : describePolicyEffect(architectureDecisionCatalog,
        architectureDecisionCatalog.policyEffects.definitions.find((definition) => definition.id === id)!)),
    projection: uiPresentationPolicyEffectsById.has(id)
      ? { support: "spatial" as const, reason: "The owner-policy resolver binds this effect to the declared decision and selected owner paths." }
      : getPolicyEffectProjection(id),
  }));
  const supported = effects.length > 0 && effects.every(({ projection }) => projection.support === "spatial");
  const httpOption = getHttpRuntimeRuleOption(rule.code);
  return {
    apiVersion: "monoatlas.rule-architecture-metadata/v3", ruleId: rule.code,
    status: descriptor.status, reason: descriptor.reason,
    projection: supported
      ? { support: "spatial", reason: "Policy effects use the shared responsibility evaluator; recognition conditions and execution are separate." }
      : { support: "unsupported", reason: effects.length ? "At least one referenced effect has no spatial evaluator; inspect each effect's support and reason." : descriptor.reason },
    effects,
    ...(httpOption ? { httpOption } : {}),
  };
}
