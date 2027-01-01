import { isArray } from "#src/features/architecture/domain/array-validation.js";
import type {
  ArchitectureDecisionCatalog, PolicyEffectCatalog, PolicyEffectDefinition, PolicyEffectInput, PolicyEffectInstance,
  PolicyEffectSelector,
} from "#src/features/architecture/domain/model.types.js";
const KINDS = ["responsibility-location", "mechanism-use", "dependency-access", "structural-requirement"];
const ROLE_VALUES = {
  role: ["domain", "application", "state", "infrastructure", "ui", "composition", "entrypoint", "shared"],
  uiRole: ["components", "hooks", "model", "mapper", "formatter"],
  stateRole: ["store", "selector", "action", "binding", "runtime", "workflow"],
};
function fail(field: string, reason: string): never { throw new TypeError(`Policy effects ${field}: ${reason}`); };
const text = (value: unknown) => typeof value === "string" && value.trim().length > 0;

function object(value: object, field: string, keys: readonly string[]) {
  if (!value || typeof value !== "object" || isArray(value)) fail(field, "must be an object");
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(field, `unknown field "${key}"`);
}

function strings(values: readonly string[], field: string, allowed?: readonly string[]) {
  if (!isArray(values) || values.length === 0 || values.some((value) => !text(value))) fail(field, "must be a non-empty string array");
  if (new Set(values).size !== values.length) fail(field, "contains duplicate references");
  if (allowed) for (const value of values) if (!allowed.includes(value)) fail(field, `unknown reference "${value}"`);
}

function selector(value: PolicyEffectSelector, field: string) {
  object(value, field, Object.keys(ROLE_VALUES));
  if (!Object.keys(value).length) fail(field, "must select a resolved role");
  for (const [key, values] of Object.entries<readonly string[]>({ ...value })) strings(values, `${field}.${key}`, ROLE_VALUES[key as keyof PolicyEffectSelector]);
}

function binding(
  value: PolicyEffectInput & { id?: string; field?: string }, field: string, effect: PolicyEffectDefinition,
  catalog: ArchitectureDecisionCatalog,
) {
  object(value, field, ["source", "id", "field", "influence", "purposes"]);
  if (!["availability", "scope", "context"].includes(value.influence)) fail(field, "unknown influence");
  strings(value.purposes, `${field}.purposes`, ["establishment", "parameterization", "target"]);
  if (value.source === "decision") {
    const decision = Object.hasOwn(catalog.decisions, value.id) ? catalog.decisions[value.id] : null;
    if (!decision) fail(field, `unknown decision "${value.id}"`);
    if (value.field !== undefined) fail(field, "decision binding uses id, not field");
    if (effect.scope === "repository" && decision.scope !== "repository") fail(field, "repository effect cannot consume a feature decision");
    if (decision.module !== effect.module && !(decision.affects ?? []).includes(effect.module)) fail(field, "decision does not affect the effect module");
  } else if (value.source === "role") {
    if (![...Object.keys(ROLE_VALUES), "module", "owner"].includes(value.field) || value.id !== undefined) fail(field, "unknown role field");
    if (value.purposes.includes("establishment")) fail(field, "role context cannot establish an effect");
  } else if (value.source === "state-contract") {
    if (value.field !== "statePolicy" || value.id !== undefined) fail(field, "state-contract binding must reference statePolicy");
    if (value.purposes.includes("establishment")) fail(field, "state context cannot establish an effect");
  } else if (value.source === "catalog-contract") {
    if (value.id !== effect.module || value.field !== undefined) fail(field, "catalog contract must reference the effect owner module");
    if (value.purposes.some((purpose) => purpose !== "establishment")) fail(field, "catalog contract can only establish an effect");
  } else fail(field, "unknown binding source");
}

/** Validate architecture-owned definitions without importing the rule registry. */
export function validatePolicyEffectDefinitions(catalog: ArchitectureDecisionCatalog, { ruleIds }: { ruleIds?: Iterable<string> } = {}): PolicyEffectCatalog {
  const envelope = catalog.policyEffects;
  const registered = ruleIds && new Set(ruleIds);
  object(envelope, "catalog", ["apiVersion", "definitions"]);
  if (envelope.apiVersion !== "monoatlas.policy-effect-definitions/v1") fail("apiVersion", "unsupported version");
  if (!isArray(envelope.definitions) || !envelope.definitions.length) fail("definitions", "must be a non-empty array");
  const ids = new Set<string>();
  for (const effect of catalog.policyEffects.definitions) validateDefinition(effect, catalog, ids, registered);
  return envelope;
}

function validateDefinition(effect: PolicyEffectDefinition, catalog: ArchitectureDecisionCatalog, ids: Set<string>, registered?: Set<string>) {
    const field = `definitions.${effect?.id}`;
    object(effect, field, ["id", "label", "description", "policy", "kind", "scope", "module", "affects", "subject", "area", "targets", "parameters", "establishedBy", "when", "conditions", "checks", "combination", "projection"]);
    if (!text(effect.id) || !/^[a-z][a-z0-9-]*$/.test(effect.id)) fail(field, "invalid definition ID");
    if (ids.has(effect.id)) fail(field, "definition identity collision");
    ids.add(effect.id);
    for (const key of ["label", "description", "subject"] as const) if (!text(effect[key])) fail(`${field}.${key}`, "must be a non-empty string");
    const module = catalog.modules[effect.module];
    if (!["repository", "feature"].includes(effect.scope) || !module || module.scope !== effect.scope) fail(field, "module and effect scope must agree and use repository or feature");
    if (effect.affects !== undefined) {
      strings(effect.affects, `${field}.affects`, Object.keys(catalog.modules));
      if (effect.scope !== "repository" || effect.affects.some((id) => catalog.modules[id].scope !== "feature")) {
        fail(`${field}.affects`, "repository effects may target only feature modules");
      }
    }
    if (!catalog.policies[effect.policy]?.modules.includes(effect.module)) fail(field, "unknown policy or effect module outside policy");
    if (!KINDS.includes(effect.kind)) fail(field, "unknown effect kind");
    // Independent prohibitions always survive another effect's permission.
    if (effect.combination !== "all-constraints") fail(field, "overlapping constraints require explicit all-constraints resolution");
    selector(effect.area, `${field}.area`);
    selector(effect.targets, `${field}.targets`);
    for (const [role, values] of Object.entries<readonly string[]>({ ...effect.targets })) {
      const area: readonly string[] | undefined = effect.area[role as keyof PolicyEffectSelector];
      if (area && values.some((value: string) => !area.includes(value))) fail(field, "target is outside the inspected area");
    }
    object(effect.parameters, `${field}.parameters`, Object.keys(effect.parameters ?? {}));
    for (const [name, value] of Object.entries(effect.parameters)) binding(value, `${field}.parameters.${name}`, effect, catalog);
    const establishment = effect.parameters[effect.establishedBy];
    if (!establishment?.purposes.includes("establishment")) fail(field, "establishedBy must reference an establishment parameter");
    if (effect.when !== undefined && !isArray(effect.when)) fail(field, "when must be an array");
    const conditionDecisions = new Set();
    for (const condition of effect.when ?? []) {
      object(condition, `${field}.when`, ["decision", "values"]);
      const decision = catalog.decisions[condition.decision];
      if (!decision || !Object.values(effect.parameters).some((input) => input.source === "decision" && input.id === condition.decision)) fail(field, "condition must reference a bound decision");
      strings(condition.values, `${field}.when.values`, Object.keys(decision.options));
      if (conditionDecisions.has(condition.decision)) fail(field, "conflicting conditions must be merged into one explicit decision predicate");
      conditionDecisions.add(condition.decision);
    }
    if (!isArray(effect.conditions)) fail(field, "conditions must be an array");
    const conditionIds = new Set();
    for (const condition of effect.conditions) {
      object(condition, `${field}.conditions`, ["id", "description"]);
      if (!text(condition.id) || !text(condition.description) || conditionIds.has(condition.id)) fail(field, "conditions require distinct IDs and descriptions");
      conditionIds.add(condition.id);
    }
    if (!isArray(effect.checks) || !effect.checks.length) fail(field, "requires check references");
    const checks = new Set();
    for (const check of effect.checks) {
      object(check, `${field}.checks`, ["rule", "evidence", "limitations"]);
      if (!/^[A-Z]+-\d{3}$/.test(check.rule) || checks.has(check.rule)) fail(field, "invalid or duplicate rule reference");
      checks.add(check.rule);
      if (registered && !registered.has(check.rule)) fail(field, `unknown rule "${check.rule}"`);
      if (!text(check.evidence) || !text(check.limitations)) fail(field, "checks require evidence and limitations");
    }
    object(effect.projection, `${field}.projection`, ["support", "reason"]);
    if (effect.projection.support !== "metadata-only" || !text(effect.projection.reason)) fail(field, "projection must state metadata-only support and its reason");
}

/** Stable tuple: parameters, labels, paths and list order do not participate. */
export function policyEffectInstanceId(definition: PolicyEffectDefinition, owner: string): string {
  if (!["repository", "feature"].includes(definition.scope)) fail("instance.scope", "must be repository or feature");
  if (!text(owner) || (definition.scope === "repository" && owner !== "repository") ||
      (definition.scope === "feature" && owner === "repository")) fail("instance.owner", "does not match definition scope");
  return JSON.stringify([definition.id, definition.scope, owner, definition.module]);
}

/** Check serialized instance identity and decision values at the metadata boundary. */
export function validatePolicyEffectInstances(catalog: ArchitectureDecisionCatalog, instances: readonly PolicyEffectInstance[]): readonly PolicyEffectInstance[] {
  const { definitions } = validatePolicyEffectDefinitions(catalog);
  if (!isArray(instances)) fail("instances", "must be an array");
  const ids = new Set<string>();
  for (const instance of instances) validateInstance(catalog, definitions, instance, ids);
  return instances;
}

function validateInstance(catalog: ArchitectureDecisionCatalog, definitions: readonly PolicyEffectDefinition[], instance: PolicyEffectInstance, ids: Set<string>) {
  validateInstanceEnvelope(instance);
  const definition = definitions.find(({ id }) => id === instance.definitionId);
  if (!definition) fail("instances", `unknown effect "${instance.definitionId}"`);
  validateInstanceIdentity(instance, definition, ids);
  validateInstanceParameters(catalog, instance, definition);
  validateInstanceScopes(instance, definition);
  validateInstanceOrigins(catalog, instance, definition);
  validateUnresolvedInputs(instance, definition);
  validateInstanceMetadata(instance, definition);
}

function validateInstanceEnvelope(instance: PolicyEffectInstance) {
  object(instance, "instances", ["definitionId", "instanceId", "scope", "owner", "module", "affects", "policy", "kind", "subject", "parameters", "origins", "applicability", "area", "targets", "unresolvedInputs", "conditions", "checks", "combination", "projection", "execution"]);
  if (!isArray(instance.origins)) fail("instances.origins", "must be an array");
  if (!isArray(instance.unresolvedInputs)) fail("instances.unresolvedInputs", "must be an array");
}

function validateInstanceIdentity(instance: PolicyEffectInstance, definition: PolicyEffectDefinition, ids: Set<string>) {
  if (instance.scope !== definition.scope || instance.module !== definition.module) fail("instances", "incompatible effect scope or module");
  if (JSON.stringify(instance.affects ?? []) !== JSON.stringify(definition.affects ?? [])) fail("instances", "incompatible affects targets");
  for (const key of ["policy", "kind", "subject", "combination"] as const) if (instance[key] !== definition[key]) fail("instances", `incompatible ${key}`);
  const identity = policyEffectInstanceId(definition, instance.owner);
  if (instance.instanceId !== identity || ids.has(identity)) fail("instances", "instance identity collision or invalid identity");
  ids.add(identity);
  if (!["applicable", "out-of-scope", "unknown"].includes(instance.applicability)) fail("instances", "unknown applicability");
}

function validateInstanceParameters(catalog: ArchitectureDecisionCatalog, instance: PolicyEffectInstance, definition: PolicyEffectDefinition) {
  object(instance.parameters, "instances.parameters", Object.keys(definition.parameters));
  for (const key of Object.keys(instance.parameters ?? {})) {
    const input = definition.parameters[key];
    const value = instance.parameters[key];
    if (input?.source === "decision") {
      if (value !== null && !Object.hasOwn(catalog.decisions[input.id].options, value)) fail("instances", `incompatible value for decision "${input.id}"`);
    } else if (input?.source === "catalog-contract") {
      if (value !== input.id || input.id !== instance.module) fail("instances", "incompatible catalog contract parameter");
    } else fail("instances", `unknown decision parameter "${key}"`);
  }
  for (const [name, input] of Object.entries(definition.parameters)) {
    if (["decision", "catalog-contract"].includes(input.source) && !Object.hasOwn(instance.parameters ?? {}, name)) fail("instances", `missing decision parameter "${name}"`);
  }
}

function validateInstanceScopes(instance: PolicyEffectInstance, definition: PolicyEffectDefinition) {
  for (const key of ["area", "targets"] as const) {
    selector(instance[key], `instances.${key}`);
    const actual: Record<string, readonly string[]> = { ...instance[key] };
    const expected: Record<string, readonly string[]> = { ...definition[key] };
    if (Object.keys(actual).length !== Object.keys(expected).length || Object.entries(expected).some(([role, values]) =>
      actual[role]?.length !== values.length || values.some((value: string) => !actual[role].includes(value)))) fail("instances", `incompatible ${key} scope`);
  }
}

function validateInstanceOrigins(catalog: ArchitectureDecisionCatalog, instance: PolicyEffectInstance, definition: PolicyEffectDefinition) {
  const origins = new Set<string>();
  for (const origin of instance.origins) {
    object(origin, "instances.origins", ["parameter", "purpose", "decision", "catalog"]);
    const input = definition.parameters[origin.parameter];
    const key = JSON.stringify([origin.parameter, origin.purpose]);
    if (!input?.purposes.includes(origin.purpose) || origins.has(key)) fail("instances.origins", "incompatible provenance");
    validateOrigin(catalog, instance, origin, input);
    origins.add(key);
  }
  for (const [name, input] of Object.entries(definition.parameters)) {
    if ((input.source === "decision" && instance.parameters[name] !== null || input.source === "catalog-contract") && input.purposes.some((purpose) =>
      !origins.has(JSON.stringify([name, purpose])))) fail("instances.origins", "missing decision provenance");
  }
}

function validateOrigin(catalog: ArchitectureDecisionCatalog, instance: PolicyEffectInstance, origin: PolicyEffectInstance["origins"][number], input: PolicyEffectDefinition["parameters"][string]) {
  if (input.source === "decision") {
    const record = origin.decision;
    if (!record || origin.catalog !== undefined || record.kind !== "decision" || record.id !== input.id || record.value !== instance.parameters[origin.parameter] ||
        record.scope !== catalog.decisions[input.id].scope || record.module !== catalog.decisions[input.id].module ||
        typeof record.active !== "boolean" || !isArray(record.affectedModules) ||
        record.affectedModules.some((module: string) => !Object.hasOwn(catalog.modules, module)) ||
        !["feature", "configuration", "blueprint", "preset"].includes(record.source) ||
        record.owner !== (catalog.decisions[input.id].scope === "repository" ? "repository" : instance.owner)) fail("instances.origins", "incompatible decision provenance");
  } else if (input.source === "catalog-contract") {
    if (origin.decision !== undefined || origin.catalog?.kind !== "catalog-contract" || origin.catalog.id !== input.id ||
        origin.catalog.module !== instance.module || instance.parameters[origin.parameter] !== input.id) fail("instances.origins", "incompatible catalog contract provenance");
  } else fail("instances.origins", "only decisions and catalog contracts can establish effects");
}

function validateUnresolvedInputs(instance: PolicyEffectInstance, definition: PolicyEffectDefinition) {
  const context = Object.entries(definition.parameters).filter(([, input]) => !["decision", "catalog-contract"].includes(input.source));
  if (instance.unresolvedInputs.length !== context.length) fail("instances.unresolvedInputs", "missing context dependencies");
  const unresolved = new Set();
  for (const input of instance.unresolvedInputs) {
    object(input, "instances.unresolvedInputs", ["parameter", "source", "field", "influence", "purposes", "status"]);
    const binding = definition.parameters[input.parameter];
    if (!binding || binding.source === "decision" || binding.source === "catalog-contract" || unresolved.has(input.parameter) ||
        binding.source !== input.source || binding.field !== input.field || binding.influence !== input.influence ||
        !isArray(input.purposes) || input.purposes.length !== binding.purposes.length ||
        binding.purposes.some((purpose) => !input.purposes.includes(purpose)) || input.status !== "context-required") fail("instances.unresolvedInputs", "incompatible context dependency");
    unresolved.add(input.parameter);
  }
}

function validateInstanceMetadata(instance: PolicyEffectInstance, definition: PolicyEffectDefinition) {
  for (const key of ["checks", "conditions"] as const) {
    if (!isArray(instance[key]) || JSON.stringify(instance[key]) !== JSON.stringify(definition[key])) fail("instances", `incompatible ${key}`);
  }
  object(instance.projection, "instances.projection", ["support", "reason"]);
  if (instance.projection.support !== "metadata-only" || instance.projection.reason !== definition.projection.reason || instance.execution !== null) fail("instances", "metadata cannot change projection support or claim execution evidence");
}
