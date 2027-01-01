import type { ArchitectureChoiceExplanation, ArchitectureChoiceRelationship, ArchitectureChoiceRequest, ArchitectureExplanationNode } from "#src/features/architecture/domain/choice-explanation.types.js";
import { architectureDecisionCatalog } from "#src/features/architecture/domain/decisions.js";
import type {
  ArchitectureChoiceOption, ArchitectureRequirement, ReferenceArchitecture
} from "#src/features/architecture/domain/model.types.js";
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";

const requirementIds = (requirement?: ArchitectureRequirement): readonly string[] => typeof requirement === "string" ? [requirement] : requirement ?? [];

export function isArchitectureDecisionVisible(reference: ReferenceArchitecture, decisionId: string): boolean {
  const definition = architectureDecisionCatalog.decisions[decisionId];
  const state = definition && architectureDecisionCatalog.modules[definition.module]?.state;
  if (!state?.subscriptionDecision || state.subscriptionDecision !== decisionId) return true;
  return reference.decisionRecord.some((entry) => entry.id === state.engineDecision && entry.active && entry.value === "zustand");
}

export function choiceLocation(scope: string, featureName?: string): string {
  return scope === "repository" ? "Entire repository" : featureName ? `Feature: ${featureName}` : "Feature defaults";
}

export function decisionExplanationNode(id: string, values: readonly string[], featureName?: string): ArchitectureExplanationNode {
  const definition = architectureDecisionCatalog.decisions[id];
  return { label: definition.label, values: values.map((value) => definition.options[value].label),
    location: choiceLocation(definition.scope, featureName), identity: definition.identity };
}

function disabledExtensionRelationships(
  reference: ReferenceArchitecture, records: ReferenceArchitecture, featureName: string | undefined,
  subject: ArchitectureExplanationNode, extensionId: string,
): ArchitectureChoiceRelationship[] {
  const target = { ...subject, values: ["On"], state: undefined };
  const local = featureName === undefined ? reference.architecture : reference.architecture.features[featureName];
  const relationships: ArchitectureChoiceRelationship[] = [];
  for (const record of records.extensionRecord) {
    if (!record.enabled || !Object.hasOwn(local?.extensions ?? {}, record.id) || !requirementIds(architectureDecisionCatalog.extensions[record.id].requires).includes(extensionId)) continue;
    const definition = architectureDecisionCatalog.extensions[record.id];
    relationships.push({ source: { label: definition.label, values: ["On"], identity: definition.identity,
      location: choiceLocation(definition.scope, featureName), state: "Selected" }, target, satisfied: false, actual: "Off", actualLabel: "With this choice",
    action: `Disable ${definition.label} before turning off ${subject.label}.` });
  }
  for (const record of records.decisionRecord) {
    if (!record.active || !Object.hasOwn(local?.decisions ?? {}, record.id)) continue;
    const definition = architectureDecisionCatalog.decisions[record.id];
    const required = [...requirementIds(definition.requires), ...requirementIds(definition.options[record.value].requires)];
    if (!required.includes(extensionId)) continue;
    relationships.push({ source: { ...decisionExplanationNode(record.id, [record.value], featureName), state: "Selected" }, target,
      satisfied: false, actual: "Off", actualLabel: "With this choice",
      action: `Retire the scoped ${definition.label} choice when disabling ${subject.label}. Use the supported transition if a migration is required.` });
  }
  for (const record of records.presetRecord) {
    const definition = architectureDecisionCatalog.presets[record.module];
    if (!requirementIds(definition.requires).includes(extensionId)) continue;
    relationships.push({ source: { label: definition.label, values: [definition.options[record.preset].label],
      location: choiceLocation("feature", featureName), identity: architectureDecisionCatalog.modules[record.module].identity, state: "Selected" }, target,
    satisfied: false, actual: "Off", actualLabel: "With this choice", action: `Remove the ${definition.label} profile before disabling ${subject.label}.` });
  }
  return relationships;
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
      const definition = architectureDecisionCatalog.extensions[id];
      const target = { label: definition.label, values: ["On"], location: choiceLocation(definition.scope, featureName), identity: definition.identity };
      relationships.push({ source: from, target, satisfied: enabled.get(id) === true, actual: enabled.get(id) ? "On" : "Off",
        action: `Enable ${definition.label} in ${architectureDecisionCatalog.configurationCategories[Object.keys(architectureDecisionCatalog.configurationCategories).find((category) => architectureDecisionCatalog.configurationCategories[category].modules.includes(definition.module)) ?? ""]?.label ?? "Configuration"}.` });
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
    const definition = architectureDecisionCatalog.decisions[request.id];
    const option = definition.options[request.value];
    subject = { ...decisionExplanationNode(request.id, [request.value], featureName), state: "Requested" };
    requires = [...requirementIds(definition.requires), ...requirementIds(option.requires)];
    description = option.description;
    candidate.set(request.id, request.value);
    changed.add(request.id);
  } else if (request.kind === "preset") {
    const definition = architectureDecisionCatalog.presets[request.id];
    const option = definition.options[request.value];
    subject = { label: definition.label, values: [option.label], location: choiceLocation("feature", featureName),
      identity: architectureDecisionCatalog.modules[request.id].identity, state: "Requested" };
    requires = definition.requires;
    description = option.description;
    const overrides = featureName === undefined ? {} : reference.architecture.features[featureName]?.decisions ?? {};
    for (const [id, value] of Object.entries(option.decisions)) if (!Object.hasOwn(overrides, id)) { candidate.set(id, value); changed.add(id); }
  } else {
    const definition = architectureDecisionCatalog.extensions[request.id];
    subject = { label: definition.label, values: [request.value ? "On" : "Off"], location: choiceLocation(definition.scope, featureName), identity: definition.identity, state: "Requested" };
    requires = request.value ? definition.requires : undefined;
    description = definition.description;
    enabled[request.id] = request.value;
  }
  const relationships = extensionRelationships(records, subject, requires, featureName);
  if (request.kind === "extension" && !request.value) {
    relationships.push(...disabledExtensionRelationships(reference, records, featureName, subject, request.id));
  }
  const active = (id: string) => {
    const definition = architectureDecisionCatalog.decisions[id];
    const value = candidate.get(id);
    if (!definition || value === undefined || value === null || !definition.options[value]) return false;
    return [...requirementIds(definition.requires), ...requirementIds(definition.options[value].requires)].every((extension) => enabled[extension]);
  };
  if (request.kind !== "extension") {
    for (const [id, value] of candidate) {
      if (!changed.has(id) && !active(id)) continue;
      const definition = architectureDecisionCatalog.decisions[id];
      for (const [required, allowed] of Object.entries(definition.options[value].requiresDecisions ?? {})) {
        const satisfied = active(required) && allowed.includes(candidate.get(required)!);
        if (!changed.has(id) && (satisfied || !changed.has(required))) continue;
        const actual = architectureDecisionCatalog.decisions[required].options[candidate.get(required)!]?.label ?? "No choice";
        const compatibleSources = Object.values(definition.options).filter((option) =>
          [...requirementIds(definition.requires), ...requirementIds(option.requires)].every((extension) => enabled[extension]) &&
          Object.entries(option.requiresDecisions ?? {}).every(([dependency, values]) => active(dependency) && values.includes(candidate.get(dependency)!)))
          .map((option) => option.label);
        relationships.push({
          source: { ...decisionExplanationNode(id, [value], featureName), state: changed.has(id) ? "Requested" : "Selected" },
          target: decisionExplanationNode(required, allowed, featureName), satisfied,
          actual: active(required) ? actual : `${actual} (capability off)`, actualLabel: changed.has(required) ? "With this choice" : "Currently",
          action: changed.has(id)
            ? `Set ${architectureDecisionCatalog.decisions[required].label} to ${allowed.map((option) => architectureDecisionCatalog.decisions[required].options[option].label).join(" or ")} first.`
            : compatibleSources.length
              ? `Set ${definition.label} to ${compatibleSources.join(" or ")} before changing ${architectureDecisionCatalog.decisions[required].label}.`
              : `Review the required ${definition.label} contract before changing ${architectureDecisionCatalog.decisions[required].label}.`,
        });
      }
    }
  }
  const notes = [];
  for (const reason of availability.reasons) {
    if (reason.code === "repository-scope") notes.push("This setting applies to the entire repository. Change it in Configuration at repository scope.");
    if (reason.code === "override-not-allowed") notes.push(`The ${architectureDecisionCatalog.blueprints[reference.architecture.blueprint].label} blueprint keeps this choice shared. A feature cannot override it.`);
    if (reason.code === "feature-required") notes.push("Select a feature in Configuration before choosing a feature profile.");
    if (reason.code === "supported-transition") notes.push("Disabling this capability requires a planned migration of its existing state code. The transition command is available in Technical details.");
  }
  if (!availability.available && !relationships.some((edge) => !edge.satisfied) && !notes.length) notes.push("This choice cannot be combined with the current architecture. The resolver's full diagnostic is available in Technical details.");
  return { subject, description, relationships, notes, technical: availability.reasons };
}
