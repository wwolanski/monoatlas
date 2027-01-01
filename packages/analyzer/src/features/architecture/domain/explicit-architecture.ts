import { catalog } from "#src/features/architecture/domain/catalog-data.js";
import { resolveArchitectureSelections } from "#src/features/architecture/domain/decisions.js";
import type { ArchitectureInput, ExplicitArchitecture, ExplicitArchitectureOptions, ArchitecturePresetSelection } from "#src/features/architecture/domain/model.types.js";
import { normalizeArchitecture } from "#src/features/architecture/domain/reference.js";
import { uiPresentationDecisionSchemas } from "#src/features/architecture/domain/ui-presentation-policy.js";

const layerIds = ["domain", "application", "infrastructure", "ui", "composition"] as const;
const decisionIds = Object.keys(catalog.decisions);
const legacyOptionalDecisionIds = new Set(["ports-and-adapters-layout"]);
const extensionIds = Object.keys(catalog.extensions);
const featureDecisionIds = catalog.blueprints["feature-layered"].featureOverrides;
const featureExtensionIds = catalog.blueprints["feature-layered"].extensionOverrides;

const issue = (field: string, code: string, message: string, hint: string) => ({ field, code, message, hint });
const isMapping = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const extensionIdsFor = (requirement?: string | readonly string[]): readonly string[] => requirement === undefined ? [] : typeof requirement === "string" ? [requirement] : requirement;

function reviveActivatedNullChoices(input: ArchitectureInput | ExplicitArchitecture) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const blueprint = catalog.blueprints[input.blueprint ?? "feature-layered"];
  if (!blueprint) return input;
  const rootExtensions = { ...blueprint.extensions, ...(input.extensions ?? {}) };
  const result: Omit<typeof input, "features"> & { features?: Record<string, { decisions?: Record<string, string | null>; extensions?: Record<string, boolean>; presets?: Record<string, ArchitecturePresetSelection> }> } = structuredClone(input);
  const revive = (decisions: Record<string, string | null> = {}, extensions: Record<string, boolean>) => {
    for (const [id, value] of Object.entries(decisions ?? {})) {
      if (value !== null) continue;
      const definition = catalog.decisions[id];
      if (!definition) continue;
      const enabled = { ...rootExtensions, ...extensions };
      if (!extensionIdsFor(definition.requires).every((required) => enabled[required])) continue;
      const fallback = blueprint.decisions[id];
      if (typeof fallback !== "string" || !Object.hasOwn(definition.options, fallback)) continue;
      if (!extensionIdsFor(definition.options[fallback].requires).every((required) => enabled[required])) continue;
      decisions[id] = fallback;
    }
  };
  revive(result.decisions, {});
  for (const feature of Object.values(result.features ?? {})) {
    feature.decisions ??= {};
    const enabled = { ...rootExtensions, ...(feature.extensions ?? {}) };
    for (const [id, value] of Object.entries(result.decisions ?? {})) {
      const definition = catalog.decisions[id];
      if (value !== null || !definition || definition.scope !== "feature" || Object.hasOwn(feature.decisions, id)) continue;
      if (!extensionIdsFor(definition.requires).every((required) => enabled[required])) continue;
      const fallback = blueprint.decisions[id];
      if (typeof fallback === "string" && Object.hasOwn(definition.options, fallback) &&
          extensionIdsFor(definition.options[fallback].requires).every((required) => enabled[required])) {
        feature.decisions[id] = fallback;
      }
    }
    revive(feature.decisions, feature.extensions ?? {});
  }
  return result;
}

type ExplicitIssue = ReturnType<typeof issue>;

function validateFeatureDeclarations(value: Record<string, unknown>, featureNames: readonly string[], issues: ExplicitIssue[]) {
  if (!isMapping(value.features)) {
    issues.push(issue("architecture.features", "type", "Architecture features must be an object.", "Declare each discovered feature with its complete overridable choices."));
    for (const name of featureNames) issues.push(issue(`architecture.features.${name}`, "required", `Architecture must declare feature ${name}.`, "Add a complete feature architecture entry, including empty presets when unused."));
    return;
  }
  const expectedNames = [...new Set(featureNames)].sort();
  for (const name of expectedNames) if (!Object.hasOwn(value.features, name)) {
    issues.push(issue(`architecture.features.${name}`, "required", `Architecture must declare feature ${name}.`, "Add a complete feature architecture entry, including empty presets when unused."));
  }
  for (const name of Object.keys(value.features)) if (featureNames.length && !expectedNames.includes(name)) {
    issues.push(issue(`architecture.features.${name}`, "unexpected", `Architecture declares feature ${name}, which is not in the discovered feature set.`, "Remove the stale feature entry or restore that feature directory."));
  }
  for (const [name, feature] of Object.entries(value.features)) validateFeatureDeclaration(name, feature, issues);
}

function validateFeatureDeclaration(name: string, feature: unknown, issues: ExplicitIssue[]) {
  const field = `architecture.features.${name}`;
  if (!isMapping(feature)) {
    issues.push(issue(field, "type", "Feature architecture must be an object.", "Declare decisions, extensions, and presets explicitly."));
    return;
  }
  for (const key of ["decisions", "extensions", "presets"]) if (!Object.hasOwn(feature, key)) {
    issues.push(issue(`${field}.${key}`, "required", `Feature architecture must declare ${key}.`, `Add ${field}.${key} explicitly; use an empty object when there are no selections.`));
  }
  validateFeatureDecisionDeclarations(feature, name, field, issues);
  validateFeatureExtensionDeclarations(feature, name, field, issues);
  if (Object.hasOwn(feature, "presets") && !isMapping(feature.presets)) {
    issues.push(issue(`${field}.presets`, "type", "Feature presets must be an object.", "Use an empty object when the feature has no selected presets."));
  }
}

function validateFeatureDecisionDeclarations(feature: Record<string, unknown>, name: string, field: string, issues: ExplicitIssue[]) {
  if (isMapping(feature.decisions)) {
    for (const id of featureDecisionIds) if (!legacyOptionalDecisionIds.has(id) && !Object.hasOwn(feature.decisions, id)) {
      issues.push(issue(`${field}.decisions.${id}`, "required", `Feature ${name} must declare decision ${id}.`, "Set a catalog option or null when inactive."));
    }
    for (const id of Object.keys(feature.decisions)) if (!featureDecisionIds.includes(id) && !Object.hasOwn(uiPresentationDecisionSchemas, id)) {
      issues.push(issue(`${field}.decisions.${id}`, "unexpected", `Decision ${id} cannot be overridden by a feature.`, "Use only the feature decisions allowed by the selected blueprint."));
    }
  } else if (Object.hasOwn(feature, "decisions")) {
    issues.push(issue(`${field}.decisions`, "type", "Feature decisions must be an object.", "Declare every blueprint-allowed feature decision."));
  }
}

function validateFeatureExtensionDeclarations(feature: Record<string, unknown>, name: string, field: string, issues: ExplicitIssue[]) {
  if (isMapping(feature.extensions)) {
    if (Object.hasOwn(feature.extensions, "explicit-ports")) {
      issues.push(issue(`${field}.extensions.explicit-ports`, "replaced", `Replace ${field}.extensions.explicit-ports with ${field}.extensions.ports-and-adapters; review this feature's choice.`, `Set ${field}.extensions.ports-and-adapters explicitly.`));
    }
    for (const id of featureExtensionIds) if (!Object.hasOwn(feature.extensions, id)) {
      issues.push(issue(`${field}.extensions.${id}`, "required", `Feature ${name} must declare extension ${id}.`, "Set the extension explicitly to true or false."));
    }
    for (const id of Object.keys(feature.extensions)) if (!featureExtensionIds.includes(id)) {
      issues.push(issue(`${field}.extensions.${id}`, "unexpected", `Extension ${id} cannot be overridden by a feature.`, "Use only the feature extensions allowed by the selected blueprint."));
    }
  } else if (Object.hasOwn(feature, "extensions")) {
    issues.push(issue(`${field}.extensions`, "type", "Feature extensions must be an object.", "Declare every blueprint-allowed feature extension."));
  }
}

/** Expand draft choices into the complete, effective architecture contract for persistence. */
export function materializeArchitecture(
  input: ArchitectureInput | ExplicitArchitecture | null, { featureNames = [] }: ExplicitArchitectureOptions = {},
): ExplicitArchitecture | null {
  if (input === null) return null;
  const architecture = normalizeArchitecture(reviveActivatedNullChoices(input ?? {}));
  const root = resolveArchitectureSelections(architecture);
  const decisions = Object.fromEntries(root.decisionRecord.map(({ id, value, active }) => [id, active ? value : null]));
  for (const id of Object.keys(uiPresentationDecisionSchemas)) {
    if (Object.hasOwn(architecture.decisions, id)) decisions[id] = architecture.decisions[id];
  }
  const extensions = Object.fromEntries(root.extensionRecord.map(({ id, enabled }) => [id, enabled]));
  const names = [...new Set([...Object.keys(architecture.features), ...featureNames])].sort();
  const features = Object.fromEntries(names.map((name) => {
    const resolved = resolveArchitectureSelections(architecture, name);
    const featureDecisions = Object.fromEntries(featureDecisionIds.map((id) => {
      const entry = resolved.decisionRecord.find((record) => record.id === id);
      return [id, entry!.active ? entry!.value : null];
    }));
    for (const id of Object.keys(uiPresentationDecisionSchemas)) {
      const selected = architecture.features[name]?.decisions;
      if (selected && Object.hasOwn(selected, id)) featureDecisions[id] = selected[id];
    }
    const featureExtensions = Object.fromEntries(featureExtensionIds.map((id) => [id,
      resolved.extensionRecord.find((record) => record.id === id)!.enabled]));
    return [name, { decisions: featureDecisions, extensions: featureExtensions,
      presets: { ...(architecture.features[name]?.presets ?? {}) } }];
  }));
  return {
    profile: "feature-layered", version: 2, blueprint: architecture.blueprint,
    layers: Object.fromEntries(layerIds.map((id) => [id, architecture.layers[id]])) as ExplicitArchitecture["layers"],
    decisions, extensions, features,
  };
}

/** Validate the complete persisted contract without filling omitted values from a blueprint. */
export function validateExplicitArchitecture(
  value: unknown, { featureNames = [] }: ExplicitArchitectureOptions = {},
): { field: string; code: string; message: string; hint: string; }[] {
  if (value === null) return [];
  const issues = [];
  if (!isMapping(value)) return [issue("architecture", "type", "Architecture must be an object.", "Declare the complete architecture contract.")];
  const requiredRoot = ["profile", "version", "blueprint", "layers", "decisions", "extensions", "features"];
  for (const key of requiredRoot) if (!Object.hasOwn(value, key)) {
    issues.push(issue(`architecture.${key}`, "required", `Architecture must declare ${key}.`, `Add architecture.${key} explicitly.`));
  }
  if (!isMapping(value.layers)) {
    issues.push(issue("architecture.layers", "type", "Architecture layers must be an object.", "Declare every supported layer name."));
    for (const id of layerIds) issues.push(issue(`architecture.layers.${id}`, "required", `Architecture must declare the ${id} layer.`, `Set architecture.layers.${id} explicitly.`));
  } else {
    for (const id of layerIds) if (!Object.hasOwn(value.layers, id)) {
      issues.push(issue(`architecture.layers.${id}`, "required", `Architecture must declare the ${id} layer.`, `Set architecture.layers.${id} explicitly.`));
    }
  }
  if (!isMapping(value.decisions)) {
    issues.push(issue("architecture.decisions", "type", "Architecture decisions must be an object.", "Declare every catalog decision, using null when inactive."));
    for (const id of decisionIds) issues.push(issue(`architecture.decisions.${id}`, "required", `Architecture must declare decision ${id}.`, "Set a catalog option or explicit null when the decision is inactive."));
  } else {
    for (const id of decisionIds) if (!legacyOptionalDecisionIds.has(id) && !Object.hasOwn(value.decisions, id)) {
      issues.push(issue(`architecture.decisions.${id}`, "required", `Architecture must declare decision ${id}.`, "Set a catalog option or explicit null when the decision is inactive."));
    }
    for (const id of Object.keys(value.decisions)) if (!Object.hasOwn(catalog.decisions, id) && !Object.hasOwn(uiPresentationDecisionSchemas, id)) {
      issues.push(issue(`architecture.decisions.${id}`, "unknown", `Unknown architecture decision ${id}.`, "Use a decision declared in MonoAtlas's architecture catalog."));
    }
  }
  if (!isMapping(value.extensions)) {
    issues.push(issue("architecture.extensions", "type", "Architecture extensions must be an object.", "Declare every catalog extension as true or false."));
    for (const id of extensionIds) issues.push(issue(`architecture.extensions.${id}`, "required", `Architecture must declare extension ${id}.`, "Set the extension explicitly to true or false."));
  } else {
    if (Object.hasOwn(value.extensions, "explicit-ports")) {
      issues.push(issue("architecture.extensions.explicit-ports", "replaced", 'Replace architecture.extensions.explicit-ports with architecture.extensions.ports-and-adapters; review the feature-scoped choice.', "Set architecture.extensions.ports-and-adapters explicitly and declare a boolean for every feature override."));
    }
    for (const id of extensionIds) if (!Object.hasOwn(value.extensions, id)) {
      issues.push(issue(`architecture.extensions.${id}`, "required", `Architecture must declare extension ${id}.`, "Set the extension explicitly to true or false."));
    }
    for (const id of Object.keys(value.extensions)) if (!Object.hasOwn(catalog.extensions, id)) {
      issues.push(issue(`architecture.extensions.${id}`, "unknown", `Unknown architecture extension ${id}.`, "Use an extension declared in MonoAtlas's architecture catalog."));
    }
  }
  validateFeatureDeclarations(value, featureNames, issues);
  if (issues.length) return issues;

  return validateChoices(value, featureNames);
}

function validateChoices(input: unknown, featureNames: readonly string[]) {
  const value = input as ExplicitArchitecture;
  const issues = [];
  try {
    if (value.profile !== "feature-layered") throw new TypeError('architecture.profile must be "feature-layered"');
    if (value.version !== 2) throw new TypeError("architecture.version must be 2");
    if (typeof value.blueprint !== "string" || !Object.hasOwn(catalog.blueprints, value.blueprint)) throw new TypeError("architecture.blueprint must name a catalog blueprint");
    for (const id of decisionIds) {
      const choice = value.decisions[id];
      if (choice === null) {
        const requirements = extensionIdsFor(catalog.decisions[id].requires);
        if (requirements.every((extension) => value.extensions[extension] === true)) {
          issues.push(issue(`architecture.decisions.${id}`, "active-null", `Decision ${id} is active and cannot be null.`, `Choose one of: ${Object.keys(catalog.decisions[id].options).join(", ")}.`));
        }
      } else if (typeof choice !== "string" || !Object.hasOwn(catalog.decisions[id].options, choice)) {
        issues.push(issue(`architecture.decisions.${id}`, "choice", `Decision ${id} must be a catalog option or null.`, `Choose one of: ${Object.keys(catalog.decisions[id].options).join(", ")}.`));
      }
    }
    for (const id of extensionIds) if (typeof value.extensions[id] !== "boolean") {
      issues.push(issue(`architecture.extensions.${id}`, "choice", `Extension ${id} must be true or false.`, "Choose true to enable the extension or false to disable it."));
    }
    for (const role of layerIds) {
      const name = value.layers[role];
      if (typeof name !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(name) || ["index", "tests", "__tests__"].includes(name)) {
        issues.push(issue(`architecture.layers.${role}`, "choice", `Layer ${role} must use a valid, non-reserved directory name.`, "Use a distinct name made from letters, digits, hyphens, or underscores."));
      }
    }
    if (new Set(Object.values(value.layers)).size !== layerIds.length) {
      issues.push(issue("architecture.layers", "duplicate", "Architecture layer names must be distinct.", "Give each layer a unique directory name."));
    }
    for (const [name, feature] of Object.entries(value.features)) {
      for (const id of featureDecisionIds) {
        const choice = feature.decisions[id];
        if (choice === null) {
          const requirements = extensionIdsFor(catalog.decisions[id].requires);
          const enabled = { ...value.extensions, ...feature.extensions };
          if (requirements.every((extension) => enabled[extension] === true)) {
            issues.push(issue(`architecture.features.${name}.decisions.${id}`, "active-null", `Decision ${id} is active for ${name} and cannot be null.`, `Choose one of: ${Object.keys(catalog.decisions[id].options).join(", ")}.`));
          }
        } else if (typeof choice !== "string" || !Object.hasOwn(catalog.decisions[id].options, choice)) {
          issues.push(issue(`architecture.features.${name}.decisions.${id}`, "choice", `Decision ${id} must be a catalog option or null.`, `Choose one of: ${Object.keys(catalog.decisions[id].options).join(", ")}.`));
        }
      }
      for (const id of featureExtensionIds) if (typeof feature.extensions[id] !== "boolean") {
        issues.push(issue(`architecture.features.${name}.extensions.${id}`, "choice", `Extension ${id} must be true or false.`, "Choose true to enable the extension or false to disable it."));
      }
      for (const [module, selection] of Object.entries(feature.presets)) {
        if (!Object.hasOwn(catalog.presets, module) || !isMapping(selection) || typeof selection.preset !== "string" ||
            !Object.hasOwn(catalog.presets[module].options, selection.preset) || selection.version !== catalog.presets[module].version) {
          issues.push(issue(`architecture.features.${name}.presets.${module}`, "preset", `Feature ${name} has an invalid preset selection for ${module}.`, "Choose a catalog preset and its current version."));
        }
      }
    }
    if (issues.length) return issues;

    const normalized = normalizeArchitecture(value);
    resolveArchitectureSelections(normalized);
    for (const name of featureNames) resolveArchitectureSelections(normalized, name);
    return [];
  } catch (error) {
    return [issue("architecture", "invalid", error instanceof Error ? error.message : "Architecture configuration is invalid.", "Review choice prerequisites and feature overrides, then declare the compatible options explicitly.")];
  }
}
