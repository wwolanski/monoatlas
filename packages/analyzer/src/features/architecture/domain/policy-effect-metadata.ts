import { isArray } from "#src/features/architecture/domain/array-validation.js";
import type {
  ArchitectureDecisionCatalog, ArchitectureModuleRecord, PolicyEffectDefinition, PolicyEffectInstance,
  PolicyEffectMetadata, ReferenceArchitecture, RuleArchitectureMetadata,
} from "#src/features/architecture/domain/model.types.js";
import { policyEffectInstanceId, validatePolicyEffectInstances } from "#src/features/architecture/domain/policy-effect-definitions.js";

function decisionMetadata(catalog: ArchitectureDecisionCatalog, id: string) {
  const definition = catalog.decisions[id];
  return {
    id, label: definition.label, description: definition.description,
    scope: definition.scope, module: definition.module,
    requires: structuredClone(definition.requires ?? []),
    options: Object.entries(definition.options).map(([value, option]) => ({
      value, label: option.label, description: option.description,
      ...Object.fromEntries((["requires", "requiresNodes", "requiresDecisions", "requiresLayers"] as const)
        .filter((key) => option[key] !== undefined).map((key) => [key, structuredClone(option[key])])),
    })),
  };
}

/** Static dependencies expand references; no effective value is invented. */
export function describePolicyEffect(
  catalog: ArchitectureDecisionCatalog, definition: PolicyEffectDefinition,
): PolicyEffectDefinition & Pick<RuleArchitectureMetadata["effects"][number], "inputs"> {
  return {
    ...structuredClone(definition),
    inputs: Object.entries(definition.parameters).map(([parameter, binding]) => ({
      parameter, ...structuredClone(binding),
      ...(binding.source === "decision" ? { decision: decisionMetadata(catalog, binding.id) } : {}),
      ...(binding.source === "catalog-contract" ? { contract: {
        id: binding.id, module: binding.id, label: catalog.modules[binding.id].label, scope: catalog.modules[binding.id].scope,
      } } : {}),
      ...(binding.source === "state-contract" ? {
        // Imported runtime/store targets may have repository scope even when
        // the consuming UI effect belongs to one feature. These are candidate
        // contracts; the adapter must identify the actual target and owner.
        contracts: Object.entries(catalog.modules).filter(([, module]) => module.state)
          .map(([id, module]) => ({
            module: id, scope: module.scope, extension: module.extension ?? null,
            decisions: Object.fromEntries(Object.entries(module.state!).map(([key, id]) => [key, decisionMetadata(catalog, id)])),
          })),
      } : {}),
    })),
  };
}

function instanceFor(definition: PolicyEffectDefinition, reference: ReferenceArchitecture, module: ArchitectureModuleRecord): PolicyEffectInstance {
  const parameters: Record<string, string | null> = {};
  const origins: PolicyEffectInstance["origins"][number][] = [];
  let missing = false;
  for (const [parameter, binding] of Object.entries(definition.parameters)) {
    if (binding.source === "catalog-contract") {
      parameters[parameter] = binding.id;
      for (const purpose of binding.purposes) origins.push({
        parameter, purpose, catalog: { kind: "catalog-contract", id: binding.id, module: definition.module },
      });
      continue;
    }
    if (binding.source !== "decision") continue;
    const record = reference.decisionRecord.find(({ id }) => id === binding.id);
    parameters[parameter] = record?.value ?? null;
    if (!record) { missing = true; continue; }
    for (const purpose of binding.purposes) origins.push({
      parameter, purpose, decision: { kind: "decision", ...structuredClone(record) },
    });
  }
  const establishmentBinding = definition.parameters[definition.establishedBy];
  const establishment = establishmentBinding.source === "decision"
    ? reference.decisionRecord.find(({ id }) => id === establishmentBinding.id)
    : module.enabled ? { active: true } : { active: false };
  const conditions = (definition.when ?? []).map(({ decision, values }) => {
    const record = reference.decisionRecord.find(({ id }) => id === decision);
    return record ? record.active && values.includes(record.value) : null;
  });
  const applicability = !module.enabled || establishment?.active === false || conditions.includes(false)
    ? "out-of-scope" : missing || conditions.includes(null) ? "unknown" : "applicable";
  return {
    definitionId: definition.id, instanceId: policyEffectInstanceId(definition, module.owner),
    scope: definition.scope, owner: module.owner, module: definition.module,
    ...(definition.affects ? { affects: structuredClone(definition.affects) } : {}),
    policy: definition.policy, kind: definition.kind, subject: definition.subject,
    parameters, origins, applicability,
    area: structuredClone(definition.area), targets: structuredClone(definition.targets),
    unresolvedInputs: Object.entries(definition.parameters).flatMap(([parameter, input]) =>
      input.source === "decision" || input.source === "catalog-contract" ? [] : [{ parameter, ...structuredClone(input), status: "context-required" as const }]),
    conditions: structuredClone(definition.conditions), checks: structuredClone(definition.checks),
    combination: definition.combination, projection: structuredClone(definition.projection),
    // Rule execution and optional per-effect evidence are separate observations.
    execution: null,
  };
}

/** Resolve metadata only, before seed filtering and without executing checkers. */
export function resolvePolicyEffectMetadata(catalog: ArchitectureDecisionCatalog, references: readonly ReferenceArchitecture[] = []): PolicyEffectMetadata {
  if (!isArray(references)) throw new TypeError("Policy effect references must be an array");
  const instances = new Map<string, PolicyEffectInstance>();
  for (const reference of references) {
    if (reference?.profile !== "feature-layered" || reference.version !== 2) throw new TypeError("Policy effects require a resolved feature-layered reference");
    for (const definition of catalog.policyEffects.definitions) {
      const module = reference.moduleRecord.find(({ id }) => id === definition.module);
      if (!module) throw new TypeError(`Missing policy effect owner module ${definition.module}`);
      const instance = instanceFor(definition, reference, module);
      const previous = instances.get(instance.instanceId);
      if (previous && JSON.stringify(previous) !== JSON.stringify(instance)) throw new TypeError(`Policy effect instance identity collision ${instance.instanceId}`);
      instances.set(instance.instanceId, instance);
    }
  }
  const effects = [...instances.values()].sort((a, b) => a.instanceId.localeCompare(b.instanceId));
  validatePolicyEffectInstances(catalog, effects);
  return {
    apiVersion: "monoatlas.policy-effect-metadata/v1",
    status: references.length ? "metadata-only" : "no-profile",
    effects,
  };
}
