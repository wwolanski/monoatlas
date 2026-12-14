import { architectureDecisionCatalog, choiceLocation, decisionExplanationNode, extensionRelationships, libraryIntegrationCatalog, seedRuntimeCatalog } from "@monoatlas/analyzer/architecture";

import type { ArchitectureChoiceExplanation, ArchitectureChoiceRelationship, ArchitectureExplanationNode, ArchitectureReferenceNode, DecisionReferenceArchitecture } from "@monoatlas/analyzer/architecture";


export function explainSeedExample(reference: DecisionReferenceArchitecture, featureName: string, id: string, reasons: readonly string[]): ArchitectureChoiceExplanation {
  const definition = architectureDecisionCatalog.examples[id];
  const subject: ArchitectureExplanationNode = { label: "Example content", values: [definition.label], location: choiceLocation("feature", featureName), state: "Requested" };
  const requirements = { ...definition.requiresDecisions };
  const integration = definition.integration ? libraryIntegrationCatalog.integrations[definition.integration] : undefined;
  if (integration) requirements[integration.decision] = [integration.value];
  const relationships = extensionRelationships(reference, subject, definition.requires, featureName);
  for (const [decision, values] of Object.entries(requirements)) {
    const record = reference.decisionRecord.find((entry) => entry.id === decision);
    const option = record?.value ? architectureDecisionCatalog.decisions[decision]?.options[record.value] : undefined;
    const target = decisionExplanationNode(decision, values, featureName);
    relationships.push({ source: subject, target, satisfied: Boolean(record?.active && values.includes(record.value)),
      actual: option ? `${option.label}${record?.active ? "" : " (capability off)"}` : "Not selected",
      action: `Select ${target.values.join(" or ")} for ${target.label}.` });
    relationships.push(...extensionRelationships(reference, target, architectureDecisionCatalog.decisions[decision].requires, featureName));
  }
  return { subject, description: definition.description, relationships, notes: [],
    technical: reasons.map((message) => ({ code: "example-unavailable", message })) };
}

export function explainSeedNode(reference: DecisionReferenceArchitecture, node: ArchitectureReferenceNode,
  reason: string | null, excludedParent?: ArchitectureReferenceNode): ArchitectureChoiceExplanation {
  const subject: ArchitectureExplanationNode = { label: node.contentKind === "starter" ? "Optional starter file" : node.seedSelection === "area" ? "Repository starter area" : "Seed location",
    values: [node.path], location: choiceLocation(node.owner === "repository" ? "repository" : "feature", node.owner) };
  const relationships: ArchitectureChoiceRelationship[] = [];
  const notes: string[] = [];
  if (excludedParent) {
    relationships.push({ source: subject, target: { label: "Repository starter area", values: [excludedParent.path], location: "Entire repository" },
      satisfied: false, actual: "Excluded from seed", action: `Include ${excludedParent.path} in Repository starters first.` });
  }
  const dependencies = (architectureDecisionCatalog.generationDependencies ?? []).filter((dependency) => {
    const requiredOwner = dependency.requires.owner === "feature" ? reference.nodes.find((entry) => entry.role === "feature")?.owner : "repository";
    const required = reference.nodes.find((entry) => entry.nodeId === dependency.requires.nodeId && entry.owner === requiredOwner);
    return required && node.owner === requiredOwner && (required.path === node.path || required.path.startsWith(`${node.path}/`)) &&
      reference.extensionRecord.some((entry) => entry.id === dependency.when.extension && entry.enabled === dependency.when.enabled) &&
      reference.decisionRecord.some((entry) => entry.id === dependency.when.decision && entry.active && entry.value === dependency.when.value) &&
      Object.entries(dependency.when.requiresDecisions ?? {}).every(([id, values]) => reference.decisionRecord.some((entry) => entry.id === id && entry.active && values.includes(entry.value)));
  });
  for (const dependency of dependencies) {
    const extension = architectureDecisionCatalog.extensions[dependency.when.extension];
    const conditions: ArchitectureExplanationNode[] = [{ label: extension.label, values: [dependency.when.enabled ? "On" : "Off"], identity: extension.identity,
      location: choiceLocation(extension.scope, reference.nodes.find((entry) => entry.role === "feature")?.owner) },
      ...Object.entries(dependency.when.requiresDecisions ?? {}).map(([id, values]) => decisionExplanationNode(id, values, node.owner === "repository" ? undefined : node.owner))];
    relationships.push({ source: { ...decisionExplanationNode(dependency.when.decision, [dependency.when.value], node.owner === "repository" ? undefined : node.owner), state: "Selected" },
      target: { ...subject, label: node.path, values: ["Included in seed"] }, satisfied: false, actual: "Cannot be omitted",
      action: dependency.message, conditions });
  }
  const platformRequired = seedRuntimeCatalog["react-vite"].requiredNodes.includes(node.nodeId);
  const architectureRequired = platformRequired || node.required || node.presence === "required";
  if (architectureRequired && node.contentKind !== "starter" && node.contentKind !== "example") {
    const baseFile = node.contentKind === "base";
    relationships.push({ source: { label: platformRequired ? "Application foundation" : "Architecture contract",
      values: [platformRequired ? "React + Vite" : baseFile ? "Required base file" : "Required location"], location: subject.location },
      target: { ...subject, label: node.path, values: ["Included in seed"] }, satisfied: false,
      actual: baseFile ? "Required base file" : "Required architecture location",
      action: baseFile ? "Keep this base file in the seed to meet the active contract." : "Keep this required location in the seed." });
  }
  if (!relationships.length) notes.push("This seed location is controlled by architecture or seed settings. Review the relevant setting in Configuration.");
  const technicalMessage = reason ?? (excludedParent
    ? `Repository starter area ${excludedParent.path} is excluded from seed output.`
    : "This seed selection controls whether the optional content is included.");
  return { subject, description: node.description, relationships, notes, guidanceTitle: "How to include this starter",
    technical: [{ code: "seed-selection", message: technicalMessage }] };
}
