import catalog from "#src/features/architecture/domain/decision-catalog.json" with { type: "json" };
import { assertFeatureName } from "#src/features/architecture/domain/feature-name.js";
import { normalizeArchitecturePresets, resolveArchitecturePresets } from "#src/features/architecture/domain/presets.js";
import { extensionRequirements, validateArchitectureCatalog } from "#src/features/architecture/domain/validate-catalog.js";

const { extensionOrder } = validateArchitectureCatalog(catalog);

function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

export const architectureDecisionCatalog = freeze(catalog);

function mapping(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${field} must be a mapping`);
}

function knownKeys(value, keys, field) {
  mapping(value, field);
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new TypeError(`${field} has unknown key "${key}"`);
  }
}

function selections(value = {}, field, feature = false) {
  knownKeys(value, Object.keys(catalog.decisions), field);
  for (const [id, option] of Object.entries(value)) {
    const definition = catalog.decisions[id];
    if (feature && definition.scope !== "feature") throw new TypeError(`${field}.${id} is repository-scoped and cannot be overridden by a feature`);
    if (option !== null && (typeof option !== "string" || !Object.hasOwn(definition.options, option))) {
      throw new TypeError(`${field}.${id} must be one of: ${Object.keys(definition.options).join(", ")}`);
    }
  }
  return { ...value };
}

function extensions(value = {}, field, feature = false) {
  if (value && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, "explicit-ports")) {
    throw new TypeError(`${field}.explicit-ports is no longer supported; replace it with ports-and-adapters and review the feature-scoped choice.`);
  }
  knownKeys(value, Object.keys(catalog.extensions), field);
  for (const [id, enabled] of Object.entries(value)) {
    if (feature && catalog.extensions[id].scope !== "feature") throw new TypeError(`${field}.${id} is repository-scoped and cannot be overridden by a feature`);
    if (typeof enabled !== "boolean") throw new TypeError(`${field}.${id} must be a boolean`);
  }
  return { ...value };
}

export function resolveArchitectureSelections(architecture, featureName) {
  const feature = featureName !== undefined && Object.hasOwn(architecture.features, featureName) ? architecture.features[featureName] : {};
  const blueprint = catalog.blueprints[architecture.blueprint];
  const record = (id, definition, values, local, valueKey, defaults) => {
    const overridden = Object.hasOwn(local ?? {}, id);
    const configured = Object.hasOwn(values, id);
    const source = overridden ? "feature" : configured ? "configuration" : "blueprint";
    return { id, [valueKey]: overridden ? local[id] : configured ? values[id] : defaults[id],
      scope: definition.scope === "repository" ? "repository" : featureName === undefined ? "feature-template" : "feature",
      owner: definition.scope === "repository" ? "repository" : featureName ?? "feature-template", source };
  };
  const extensionRecord = Object.entries(catalog.extensions).map(([id, definition]) => {
    if (Object.hasOwn(feature.extensions ?? {}, id) && !blueprint.extensionOverrides.includes(id)) {
      throw new TypeError(`Blueprint ${architecture.blueprint} does not allow feature overrides of extension ${id}`);
    }
    return { ...record(id, definition, architecture.extensions, feature.extensions, "enabled", blueprint.extensions), module: definition.module };
  });
  const byId = new Map(extensionRecord.map((entry) => [entry.id, entry]));
  for (const id of extensionOrder) {
    const entry = byId.get(id);
    entry.requested = entry.enabled;
    entry.blockedBy = extensionRequirements(catalog.extensions[id]).filter((dependency) => !byId.get(dependency).enabled);
    const explicitlySelectedHere = featureName === undefined
      ? Object.hasOwn(architecture.extensions, id)
      : Object.hasOwn(feature.extensions ?? {}, id);
    if (entry.enabled && entry.blockedBy.length) {
      if (explicitlySelectedHere) throw new TypeError(`architecture${featureName === undefined ? "" : `.features.${featureName}`}.extensions.${id} requires enabled extension ${entry.blockedBy.map((dependency) => `"${dependency}"`).join(", ")}`);
      entry.enabled = false;
    }
  }
  const enabled = Object.fromEntries(extensionRecord.map((entry) => [entry.id, entry.enabled]));
  const { presetRecord, presetDecisions } = resolveArchitecturePresets(architecture, featureName, enabled);
  const decisionRecord = Object.entries(catalog.decisions).map(([id, definition]) => {
    if (Object.hasOwn(feature.decisions ?? {}, id) && !blueprint.featureOverrides.includes(id)) {
      throw new TypeError(`Blueprint ${architecture.blueprint} does not allow feature overrides of decision ${id}`);
    }
    const entry = record(id, definition, architecture.decisions, feature.decisions, "value", blueprint.decisions);
    const preset = presetDecisions.get(id);
    if (preset) {
      if (!Object.hasOwn(feature.decisions ?? {}, id)) Object.assign(entry, { value: preset.value, source: "preset" });
      Object.assign(entry, { preset, deviation: entry.value !== preset.value });
    }
    const decisionRequirements = extensionRequirements(definition);
    const required = entry.value === null ? decisionRequirements
      : [...new Set([...decisionRequirements, ...extensionRequirements(definition.options[entry.value])])];
    const active = entry.value !== null && required.every((id) => enabled[id]);
    const explicitlySelectedHere = featureName === undefined
      ? Object.hasOwn(architecture.decisions, id)
      : Object.hasOwn(feature.decisions ?? {}, id);
    if (entry.value === null && decisionRequirements.every((id) => enabled[id])) {
      throw new TypeError(`architecture${featureName === undefined ? "" : `.features.${featureName}`}.decisions.${id} cannot be null while the decision is active`);
    }
    if (!active && explicitlySelectedHere && entry.value !== null) {
      throw new TypeError(`architecture${featureName === undefined ? "" : `.features.${featureName}`}.decisions.${id} requires enabled extension ${required.filter((id) => !enabled[id]).map((id) => `"${id}"`).join(", ")} in that scope`);
    }
    const affectedModules = entry.value === null ? [] : definition.options[entry.value].affects ?? definition.affects ?? [definition.module];
    return { ...entry, active, module: definition.module,
      affectedModules: active ? affectedModules.filter((id) => !catalog.modules[id].extension || enabled[catalog.modules[id].extension]) : [] };
  });
  const resolved = new Map(decisionRecord.filter((entry) => entry.active).map((entry) => [entry.id, entry.value]));
  for (const entry of decisionRecord.filter((item) => item.active)) {
    const requirements = catalog.decisions[entry.id].options[entry.value].requiresDecisions ?? {};
    for (const [id, values] of Object.entries(requirements)) {
      if (!values.includes(resolved.get(id))) {
        const selected = catalog.decisions[entry.id];
        const required = catalog.decisions[id];
        const labels = values.map((value) => `"${required.options[value].label}"`).join(" or ");
        throw new TypeError(`Decision ${entry.id}=${entry.value} requires ${id}=${values.join(" or ")} in ${featureName ?? "the feature template"}. The selected MonoAtlas contract "${selected.label}: ${selected.options[entry.value].label}" requires "${required.label}" to use ${labels}.`);
      }
    }
  }
  return { decisionRecord, extensionRecord, presetRecord };
}

/**
 * An editor transition: changing a capability also clears dependent choices.
 * @template {{extensions?: Record<string, boolean>, decisions?: Record<string, string>, blueprint?: string}} T
 * @param {T} choices
 * @param {string} id
 * @param {boolean} enabled
 * @returns {T & {extensions: Record<string, boolean>, decisions: Record<string, string>}}
 */
export function setArchitectureExtension(choices, id, enabled) {
  if (!Object.hasOwn(catalog.extensions, id)) throw new TypeError(`Unknown architecture extension "${id}"`);
  if (typeof enabled !== "boolean") throw new TypeError(`Extension "${id}" must be a boolean`);
  selections(choices.decisions, "architecture.decisions");
  extensions(choices.extensions, "architecture.extensions");
  const blueprint = catalog.blueprints[choices.blueprint ?? "feature-layered"];
  if (!blueprint) throw new TypeError("Unknown architecture blueprint");
  const nextExtensions = { ...choices.extensions, [id]: enabled };
  const effective = (key) => nextExtensions[key] ?? blueprint.extensions[key];
  if (enabled) {
    const missing = extensionRequirements(catalog.extensions[id]).filter((key) => !effective(key));
    if (missing.length) throw new TypeError(`Extension "${id}" requires enabled extension ${missing.join(", ")}`);
  } else {
    for (const key of extensionOrder) {
      if (extensionRequirements(catalog.extensions[key]).some((dependency) => !effective(dependency))) nextExtensions[key] = false;
    }
  }
  const nextDecisions = { ...choices.decisions };
  for (const [key, value] of Object.entries(nextDecisions)) {
    if (value === null) continue;
    const definition = catalog.decisions[key];
    const requirements = [...extensionRequirements(definition), ...extensionRequirements(definition.options[value])];
    if (requirements.some((dependency) => !effective(dependency))) delete nextDecisions[key];
  }
  if (enabled) {
    for (const [key, definition] of Object.entries(catalog.decisions)) {
      const required = extensionRequirements(definition);
      // Complete declarations can explicitly mark dormant decisions as null.
      // Once activated they must resolve to a real choice, just like omitted ones.
      if (nextDecisions[key] == null && required.length && required.every(effective)) {
        const value = blueprint.decisions[key];
        if (extensionRequirements(definition.options[value]).every(effective)) nextDecisions[key] = value;
      }
    }
  }
  return { ...choices, extensions: nextExtensions, decisions: nextDecisions };
}

export function normalizeDecisionArchitecture(value, layers) {
  knownKeys(value, ["profile", "version", "blueprint", "layers", "decisions", "extensions", "features"], "architecture");
  if (value.profile !== undefined && value.profile !== "feature-layered") throw new TypeError('architecture.profile must be "feature-layered"');
  const blueprint = value.blueprint ?? "feature-layered";
  if (typeof blueprint !== "string" || !Object.hasOwn(catalog.blueprints, blueprint)) throw new TypeError(`architecture.blueprint must be one of: ${Object.keys(catalog.blueprints).join(", ")}`);
  if (value.features !== undefined) mapping(value.features, "architecture.features");
  const features = {};
  for (const [name, feature] of Object.entries(value.features ?? {})) {
    assertFeatureName(name, `architecture.features has invalid feature name "${name}"`);
    knownKeys(feature, ["decisions", "extensions", "presets"], `architecture.features.${name}`);
    features[name] = {
      decisions: selections(feature.decisions, `architecture.features.${name}.decisions`, true),
      extensions: extensions(feature.extensions, `architecture.features.${name}.extensions`, true),
      ...(feature.presets === undefined ? {} : { presets: normalizeArchitecturePresets(feature.presets, `architecture.features.${name}.presets`) }),
    };
  }
  const normalized = { profile: "feature-layered", version: 2, blueprint, layers,
    decisions: selections(value.decisions, "architecture.decisions"),
    extensions: extensions(value.extensions, "architecture.extensions"), features };
  resolveArchitectureSelections(normalized);
  for (const name of Object.keys(features)) resolveArchitectureSelections(normalized, name);
  return normalized;
}
