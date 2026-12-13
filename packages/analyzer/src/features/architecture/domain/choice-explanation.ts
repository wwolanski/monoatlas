import { architectureDecisionCatalog as catalog } from "#src/features/architecture/domain/decisions.js";
import type {
  ArchitectureChoiceOption, ArchitectureRequirement, ReferenceArchitecture, SemanticIdentity,
} from "#src/features/architecture/domain/model.js";
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";

export interface ArchitectureExplanationNode {
  readonly label: string;
  readonly values: readonly string[];
  readonly location: string;
  readonly identity?: SemanticIdentity;
  readonly state?: "Requested" | "Selected";
}
export interface ArchitectureChoiceRelationship {
  readonly source: ArchitectureExplanationNode;
  readonly target: ArchitectureExplanationNode;
  readonly satisfied: boolean;
  readonly actual: string;
  readonly actualLabel?: string;
  readonly action: string;
  readonly conditions?: readonly ArchitectureExplanationNode[];
}
export interface ArchitectureChoiceExplanation {
  readonly subject: ArchitectureExplanationNode;
  readonly description: string;
  readonly relationships: readonly ArchitectureChoiceRelationship[];
  readonly notes: readonly string[];
  readonly technical: readonly { readonly code: string; readonly message: string }[];
  readonly guidanceTitle?: string;
}
export type ArchitectureChoiceRequest =
  | { readonly kind: "decision"; readonly id: string; readonly value: string }
  | { readonly kind: "preset"; readonly id: string; readonly value: string }
  | { readonly kind: "extension"; readonly id: string; readonly value: boolean };

const requirementIds = (requirement?: ArchitectureRequirement): readonly string[] => typeof requirement === "string" ? [requirement] : requirement ?? [];

export function isArchitectureDecisionVisible(reference: ReferenceArchitecture, decisionId: string): boolean {
  const definition = catalog.decisions[decisionId];
  const state = definition && catalog.modules[definition.module]?.state;
  if (!state?.subscriptionDecision || state.subscriptionDecision !== decisionId) return true;
  return reference.decisionRecord.some((entry) => entry.id === state.engineDecision && entry.active && entry.value === "zustand");
}

export function choiceLocation(scope: string, featureName?: string): string {
  return scope === "repository" ? "Entire repository" : featureName ? `Feature: ${featureName}` : "Feature defaults";
}

export function decisionExplanationNode(id: string, values: readonly string[], featureName?: string): ArchitectureExplanationNode {
  const definition = catalog.decisions[id];
  return { label: definition.label, values: values.map((value) => definition.options[value].label),
    location: choiceLocation(definition.scope, featureName), identity: definition.identity };
}

export function extensionRelationships(
  reference: ReferenceArchitecture, source: ArchitectureExplanationNode, requirement?: ArchitectureRequirement,
  featureName?: string,
): ArchitectureChoiceRelationship[] {
  const enabled = new Map(reference.extensionRecord.map((entry) => [entry.id, entry.enabled]));
  const relationships: ArchitectureChoiceRelationship[] = [];
  const visited = new Set();
  const visit = (from: ArchitectureExplanationNode, requires?: ArchitectureRequirement) => {
    for (const id of requirementIds(requires)) {
      const definition = catalog.extensions[id];
      const target = { label: definition.label, values: ["On"], location: choiceLocation(definition.scope, featureName), identity: definition.identity };
      relationships.push({ source: from, target, satisfied: enabled.get(id) === true, actual: enabled.get(id) ? "On" : "Off",
        action: `Enable ${definition.label} in ${catalog.configurationCategories[Object.keys(catalog.configurationCategories).find((category) => catalog.configurationCategories[category].modules.includes(definition.module)) ?? ""]?.label ?? "Configuration"}.` });
      if (!visited.has(id)) { visited.add(id); visit(target, definition.requires); }
    }
  };
  visit(source, requirement);
  return relationships;
}

export function explainArchitectureChoice(
  reference: ReferenceArchitecture, featureName: string | undefined, request: ArchitectureChoiceRequest,
  availability: ArchitectureChoiceOption<string | boolean>,
): ArchitectureChoiceExplanation {
  let templateName = "monoatlasExplanationTemplate";
  while (Object.hasOwn(reference.architecture.features, templateName)) templateName += "1";
  const owner = reference.nodes.find((node) => node.role === "feature")?.owner;
  const records = owner === featureName ? reference : createReferenceArchitecture({ architecture: reference.architecture, featureName: featureName ?? templateName });
  const current = new Map(records.decisionRecord.map((entry) => [entry.id, entry.value]));
  const candidate = new Map(current);
  const enabled = Object.fromEntries(records.extensionRecord.map((entry) => [entry.id, entry.enabled]));
  const changed = new Set();
  let subject: ArchitectureExplanationNode;
  let requires;
  let description;
  if (request.kind === "decision") {
    const definition = catalog.decisions[request.id];
    const option = definition.options[request.value];
    subject = { ...decisionExplanationNode(request.id, [request.value], featureName), state: "Requested" };
    requires = [...requirementIds(definition.requires), ...requirementIds(option.requires)];
    description = option.description;
    candidate.set(request.id, request.value);
    changed.add(request.id);
  } else if (request.kind === "preset") {
    const definition = catalog.presets[request.id];
    const option = definition.options[request.value];
    subject = { label: definition.label, values: [option.label], location: choiceLocation("feature", featureName),
      identity: catalog.modules[request.id].identity, state: "Requested" };
    requires = definition.requires;
    description = option.description;
    const overrides = featureName === undefined ? {} : reference.architecture.features[featureName]?.decisions ?? {};
    for (const [id, value] of Object.entries(option.decisions)) if (!Object.hasOwn(overrides, id)) { candidate.set(id, value); changed.add(id); }
  } else {
    const definition = catalog.extensions[request.id];
    subject = { label: definition.label, values: [request.value ? "On" : "Off"], location: choiceLocation(definition.scope, featureName), identity: definition.identity, state: "Requested" };
    requires = request.value ? definition.requires : undefined;
    description = definition.description;
    enabled[request.id] = request.value;
  }
  const relationships = extensionRelationships(records, subject, requires, featureName);
  if (request.kind === "extension" && !request.value) {
    const target = { ...subject, values: ["On"], state: undefined };
    const local = featureName === undefined ? reference.architecture : reference.architecture.features[featureName];
    for (const record of records.extensionRecord) {
      if (!record.enabled || !Object.hasOwn(local?.extensions ?? {}, record.id) || !requirementIds(catalog.extensions[record.id].requires).includes(request.id)) continue;
      const definition = catalog.extensions[record.id];
      relationships.push({ source: { label: definition.label, values: ["On"], identity: definition.identity,
        location: choiceLocation(definition.scope, featureName), state: "Selected" }, target, satisfied: false, actual: "Off", actualLabel: "With this choice",
      action: `Disable ${definition.label} before turning off ${subject.label}.` });
    }
    for (const record of records.decisionRecord) {
      if (!record.active || !Object.hasOwn(local?.decisions ?? {}, record.id)) continue;
      const definition = catalog.decisions[record.id];
      const required = [...requirementIds(definition.requires), ...requirementIds(definition.options[record.value].requires)];
      if (!required.includes(request.id)) continue;
      relationships.push({ source: { ...decisionExplanationNode(record.id, [record.value], featureName), state: "Selected" }, target,
        satisfied: false, actual: "Off", actualLabel: "With this choice",
        action: `Retire the scoped ${definition.label} choice when disabling ${subject.label}. Use the supported transition if a migration is required.` });
    }
    for (const record of records.presetRecord) {
      const definition = catalog.presets[record.module];
      if (!requirementIds(definition.requires).includes(request.id)) continue;
      relationships.push({ source: { label: definition.label, values: [definition.options[record.preset].label],
        location: choiceLocation("feature", featureName), identity: catalog.modules[record.module].identity, state: "Selected" }, target,
      satisfied: false, actual: "Off", actualLabel: "With this choice", action: `Remove the ${definition.label} profile before disabling ${subject.label}.` });
    }
  }
  const active = (id: string) => {
    const definition = catalog.decisions[id];
    const value = candidate.get(id);
    if (!definition || value === undefined || value === null || !definition.options[value]) return false;
    return [...requirementIds(definition.requires), ...requirementIds(definition.options[value].requires)].every((extension) => enabled[extension]);
  };
  if (request.kind !== "extension") {
    for (const [id, value] of candidate) {
      if (!changed.has(id) && !active(id)) continue;
      const definition = catalog.decisions[id];
      for (const [required, allowed] of Object.entries(definition.options[value].requiresDecisions ?? {})) {
        const satisfied = active(required) && allowed.includes(candidate.get(required)!);
        if (!changed.has(id) && (satisfied || !changed.has(required))) continue;
        const actual = catalog.decisions[required].options[candidate.get(required)!]?.label ?? "No choice";
        const compatibleSources = Object.values(definition.options).filter((option) =>
          [...requirementIds(definition.requires), ...requirementIds(option.requires)].every((extension) => enabled[extension]) &&
          Object.entries(option.requiresDecisions ?? {}).every(([dependency, values]) => active(dependency) && values.includes(candidate.get(dependency)!)))
          .map((option) => option.label);
        relationships.push({
          source: { ...decisionExplanationNode(id, [value], featureName), state: changed.has(id) ? "Requested" : "Selected" },
          target: decisionExplanationNode(required, allowed, featureName), satisfied,
          actual: active(required) ? actual : `${actual} (capability off)`, actualLabel: changed.has(required) ? "With this choice" : "Currently",
          action: changed.has(id)
            ? `Set ${catalog.decisions[required].label} to ${allowed.map((option) => catalog.decisions[required].options[option].label).join(" or ")} first.`
            : compatibleSources.length
              ? `Set ${definition.label} to ${compatibleSources.join(" or ")} before changing ${catalog.decisions[required].label}.`
              : `Review the required ${definition.label} contract before changing ${catalog.decisions[required].label}.`,
        });
      }
    }
  }
  const notes = [];
  for (const reason of availability.reasons) {
    if (reason.code === "repository-scope") notes.push("This setting applies to the entire repository. Change it in Configuration at repository scope.");
    if (reason.code === "override-not-allowed") notes.push(`The ${catalog.blueprints[reference.architecture.blueprint].label} blueprint keeps this choice shared. A feature cannot override it.`);
    if (reason.code === "feature-required") notes.push("Select a feature in Configuration before choosing a feature profile.");
    if (reason.code === "supported-transition") notes.push("Disabling this capability requires a planned migration of its existing state code. The transition command is available in Technical details.");
  }
  if (!availability.available && !relationships.some((edge) => !edge.satisfied) && !notes.length) notes.push("This choice cannot be combined with the current architecture. The resolver's full diagnostic is available in Technical details.");
  return { subject, description, relationships, notes, technical: availability.reasons };
}
