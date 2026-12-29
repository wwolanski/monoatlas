import { catalog } from "#src/features/architecture/domain/catalog-data.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { assertFeatureName } from "#src/features/architecture/domain/feature-name.js";
import type {
  ArchitectureFeatureSelections, ArchitectureLayerPaths, ArchitectureRecordScope, ArchitectureScope,
  ArchitectureSelections, NormalizedArchitecture, ReferenceArchitecture,
} from "#src/features/architecture/domain/model.types.js";
import { normalizeArchitecturePresets, resolveArchitecturePresets } from "#src/features/architecture/domain/presets.js";
import { uiPresentationDecisionIssue, uiPresentationDecisionSchemas } from "#src/features/architecture/domain/ui-presentation-policy.js";
import { extensionRequirements, validateArchitectureCatalog } from "#src/features/architecture/domain/validate-catalog.js";

const { extensionOrder } = validateArchitectureCatalog(catalog);
export const architectureExtensionOrder: readonly string[] = Object.freeze([...extensionOrder]);

function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

export const architectureDecisionCatalog = freeze(catalog);

function mapping(value: unknown, field: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${field} must be a mapping`);
}

function knownKeys(value: unknown, keys: readonly string[], field: string): asserts value is Record<string, unknown> {
  mapping(value, field);
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new TypeError(`${field} has unknown key "${key}"`);
  }
}

function selections(value: unknown = {}, field: string, feature = false) {
  knownKeys(value, [...Object.keys(catalog.decisions), ...Object.keys(uiPresentationDecisionSchemas)], field);
  for (const [id, option] of Object.entries(value)) {
    if (Object.hasOwn(uiPresentationDecisionSchemas, id)) {
      const schema = uiPresentationDecisionSchemas[id as keyof typeof uiPresentationDecisionSchemas];
      const issue = validateDeclarations(schema, option, `${field}.${id}`)[0];
      if (issue) throw new TypeError(`${issue.field}: ${issue.message}`);
      const semantic = uiPresentationDecisionIssue(id, option);
      if (semantic) throw new TypeError(`${field}.${id}: ${semantic}`);
      continue;
    }
    const definition = catalog.decisions[id];
    if (feature && definition.scope !== "feature") throw new TypeError(`${field}.${id} is repository-scoped and cannot be overridden by a feature`);
    if (option !== null && (typeof option !== "string" || !Object.hasOwn(definition.options, option))) {
      throw new TypeError(`${field}.${id} must be one of: ${Object.keys(definition.options).join(", ")}`);
    }
  }
  return { ...value } as Record<string, string>;
}

function extensions(value: unknown = {}, field: string, feature = false) {
  if (value && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, "explicit-ports")) {
    throw new TypeError(`${field}.explicit-ports is no longer supported; replace it with ports-and-adapters and review the feature-scoped choice.`);
  }
  knownKeys(value, Object.keys(catalog.extensions), field);
  for (const [id, enabled] of Object.entries(value)) {
    if (feature && catalog.extensions[id].scope !== "feature") throw new TypeError(`${field}.${id} is repository-scoped and cannot be overridden by a feature`);
    if (typeof enabled !== "boolean") throw new TypeError(`${field}.${id} must be a boolean`);
  }
  return { ...value } as Record<string, boolean>;
}

export function resolveArchitectureSelections(
  architecture: NormalizedArchitecture, featureName?: string,
): Pick<ReferenceArchitecture, "decisionRecord" | "extensionRecord" | "presetRecord"> {
  const feature: ArchitectureFeatureSelections = featureName !== undefined && Object.hasOwn(architecture.features, featureName) ? architecture.features[featureName] : {};
  const blueprint = catalog.blueprints[architecture.blueprint];
  const record = <T>(id: string, definition: { scope: ArchitectureScope }, values: Record<string, T>, local: Record<string, T> | undefined, defaults: Record<string, T>) => {
    const overridden = Object.hasOwn(local ?? {}, id);
    const configured = Object.hasOwn(values, id);
    const source: "feature" | "configuration" | "blueprint" = overridden ? "feature" : configured ? "configuration" : "blueprint";
    const scope: ArchitectureRecordScope = definition.scope === "repository" ? "repository" : featureName === undefined ? "feature-template" : "feature";
    return { id, value: overridden ? local![id] : configured ? values[id] : defaults[id], scope,
      owner: definition.scope === "repository" ? "repository" : featureName ?? "feature-template", source };
  };
  const extensionRecord = Object.entries(catalog.extensions).map(([id, definition]) => {
    if (Object.hasOwn(feature.extensions ?? {}, id) && !blueprint.extensionOverrides.includes(id)) {
      throw new TypeError(`Blueprint ${architecture.blueprint} does not allow feature overrides of extension ${id}`);
    }
    const { value: enabled, ...fields } = record(id, definition, architecture.extensions, feature.extensions, blueprint.extensions);
    return { ...fields, enabled, module: definition.module, requested: enabled, blockedBy: [] as string[] };
  });
  const byId = new Map(extensionRecord.map((entry) => [entry.id, entry]));
  for (const id of extensionOrder) {
    const entry = byId.get(id)!;
    entry.blockedBy = extensionRequirements(catalog.extensions[id]).filter((dependency) => !byId.get(dependency)!.enabled);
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
    const entry = record(id, definition, architecture.decisions, feature.decisions, blueprint.decisions);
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
      if (!values.includes(resolved.get(id)!)) {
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
 */
export function setArchitectureExtension<T extends Partial<ArchitectureSelections>>(
  choices: T, id: string, enabled: boolean,
): T & { extensions: { [x: string]: boolean; }; decisions: Record<string, string>; } {
  if (!Object.hasOwn(catalog.extensions, id)) throw new TypeError(`Unknown architecture extension "${id}"`);
  if (typeof enabled !== "boolean") throw new TypeError(`Extension "${id}" must be a boolean`);
  selections(choices.decisions, "architecture.decisions");
  extensions(choices.extensions, "architecture.extensions");
  const blueprint = catalog.blueprints[choices.blueprint ?? "feature-layered"];
  if (!blueprint) throw new TypeError("Unknown architecture blueprint");
  const nextExtensions = { ...choices.extensions, [id]: enabled };
  const effective = (key: string) => nextExtensions[key] ?? blueprint.extensions[key];
  if (enabled) {
    const missing = extensionRequirements(catalog.extensions[id]).filter((key) => !effective(key));
    if (missing.length) throw new TypeError(`Extension "${id}" requires enabled extension ${missing.join(", ")}`);
  } else {
    for (const key of extensionOrder) {
      if (extensionRequirements(catalog.extensions[key]).some((dependency) => !effective(dependency))) nextExtensions[key] = false;
    }
  }
  const nextDecisions: Record<string, string> = { ...choices.decisions };
  for (const [key, value] of Object.entries(nextDecisions)) {
    if (value === null) continue;
    const definition = catalog.decisions[key];
    if (!definition) continue;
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

export function normalizeDecisionArchitecture(value: unknown, layers: ArchitectureLayerPaths): NormalizedArchitecture {
  knownKeys(value, ["profile", "version", "blueprint", "layers", "decisions", "extensions", "features"], "architecture");
  if (value.profile !== undefined && value.profile !== "feature-layered") throw new TypeError('architecture.profile must be "feature-layered"');
  const blueprint = value.blueprint ?? "feature-layered";
  if (typeof blueprint !== "string" || !Object.hasOwn(catalog.blueprints, blueprint)) throw new TypeError(`architecture.blueprint must be one of: ${Object.keys(catalog.blueprints).join(", ")}`);
  if (value.features !== undefined) mapping(value.features, "architecture.features");
  const features: Record<string, NormalizedArchitecture["features"][string]> = {};
  for (const [name, feature] of Object.entries(value.features ?? {})) {
    assertFeatureName(name, `architecture.features has invalid feature name "${name}"`);
    knownKeys(feature, ["decisions", "extensions", "presets"], `architecture.features.${name}`);
    features[name] = {
      decisions: selections(feature.decisions, `architecture.features.${name}.decisions`, true),
      extensions: extensions(feature.extensions, `architecture.features.${name}.extensions`, true),
      ...(feature.presets === undefined ? {} : { presets: normalizeArchitecturePresets(feature.presets, `architecture.features.${name}.presets`) }),
    };
  }
  const normalized: NormalizedArchitecture = { profile: "feature-layered", version: 2, blueprint, layers,
    decisions: selections(value.decisions, "architecture.decisions"),
    extensions: extensions(value.extensions, "architecture.extensions"), features };
  resolveArchitectureSelections(normalized);
  for (const name of Object.keys(features)) resolveArchitectureSelections(normalized, name);
  return normalized;
}
