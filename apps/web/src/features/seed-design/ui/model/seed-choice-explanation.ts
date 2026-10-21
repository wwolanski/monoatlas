import { architectureDecisionCatalog as catalog, libraryIntegrationCatalog, seedRuntimeCatalog } from "@repoatlas/analyzer/architecture";

import { choiceLocation, decisionExplanationNode, extensionRelationships } from "@web/shared/ui/architecture/model/choice-explanation.js";

import type { ArchitectureReferenceNode, DecisionReferenceArchitecture } from "@repoatlas/analyzer/architecture";
import type { ChoiceExplanation, ChoiceRelationship, ExplanationNode } from "@web/shared/ui/architecture/model/choice-explanation.types.js";


export function explainSeedExample(reference: DecisionReferenceArchitecture, featureName: string, id: string, reasons: readonly string[]): ChoiceExplanation {
  const definition = catalog.examples[id];
  const subject: ExplanationNode = { label: "Example content", values: [definition.label], location: choiceLocation("feature", featureName), state: "Requested" };
  const requirements = { ...definition.requiresDecisions };
  const integration = definition.integration ? libraryIntegrationCatalog.integrations[definition.integration] : undefined;
  if (integration) requirements[integration.decision] = [integration.value];
  const relationships = extensionRelationships(reference, subject, definition.requires, featureName);
  for (const [decision, values] of Object.entries(requirements)) {
    const record = reference.decisionRecord.find((entry) => entry.id === decision);
    const target = decisionExplanationNode(decision, values, featureName);
    relationships.push({ source: subject, target, satisfied: Boolean(record?.active && values.includes(record.value)),
      actual: record ? `${catalog.decisions[decision].options[record.value].label}${record.active ? "" : " (capability off)"}` : "Not selected",
      action: `Select ${target.values.join(" or ")} for ${target.label}.` });
    relationships.push(...extensionRelationships(reference, target, catalog.decisions[decision].requires, featureName));
  }
  return { subject, description: definition.description, relationships, notes: [],
    technical: reasons.map((message) => ({ code: "example-unavailable", message })) };
}

export function explainSeedNode(reference: DecisionReferenceArchitecture, node: ArchitectureReferenceNode,
  reason: string | null, excludedParent?: ArchitectureReferenceNode): ChoiceExplanation {
  const subject: ExplanationNode = { label: "Starter selection", values: [node.path], location: choiceLocation(node.owner === "repository" ? "repository" : "feature", node.owner) };
  const relationships: ChoiceRelationship[] = [];
  const notes: string[] = [];
  if (excludedParent) {
    relationships.push({ source: subject, target: { label: "Repository starter area", values: [excludedParent.path], location: "Entire repository" },
      satisfied: false, actual: "Excluded from seed", action: `Include ${excludedParent.path} in Repository starters first.` });
  }
  const dependencies = (catalog.generationDependencies ?? []).filter((dependency) => {
    const requiredOwner = dependency.requires.owner === "feature" ? reference.nodes.find((entry) => entry.role === "feature")?.owner : "repository";
    const required = reference.nodes.find((entry) => entry.nodeId === dependency.requires.nodeId && entry.owner === requiredOwner);
    return required && node.owner === requiredOwner && (required.path === node.path || required.path.startsWith(`${node.path}/`)) &&
      reference.extensionRecord.some((entry) => entry.id === dependency.when.extension && entry.enabled === dependency.when.enabled) &&
      reference.decisionRecord.some((entry) => entry.id === dependency.when.decision && entry.active && entry.value === dependency.when.value) &&
      Object.entries(dependency.when.requiresDecisions ?? {}).every(([id, values]) => reference.decisionRecord.some((entry) => entry.id === id && entry.active && values.includes(entry.value)));
  });
  for (const dependency of dependencies) {
    const extension = catalog.extensions[dependency.when.extension];
    const conditions: ExplanationNode[] = [{ label: extension.label, values: [dependency.when.enabled ? "On" : "Off"], identity: extension.identity,
      location: choiceLocation(extension.scope, reference.nodes.find((entry) => entry.role === "feature")?.owner) },
      ...Object.entries(dependency.when.requiresDecisions ?? {}).map(([id, values]) => decisionExplanationNode(id, values, node.owner === "repository" ? undefined : node.owner))];
    relationships.push({ source: { ...decisionExplanationNode(dependency.when.decision, [dependency.when.value], node.owner === "repository" ? undefined : node.owner), state: "Selected" },
      target: { ...subject, label: node.path, values: ["Included in seed"] }, satisfied: false, actual: "Cannot be omitted",
      action: dependency.message, conditions });
  }
  const platformRequired = seedRuntimeCatalog["react-vite"].requiredNodes.includes(node.nodeId);
  if (platformRequired || node.required || node.presence === "required") {
    relationships.push({ source: { label: platformRequired ? "Application foundation" : "Architecture contract", values: [platformRequired ? "React + Vite" : "Required location"], location: subject.location },
      target: { ...subject, label: node.path, values: ["Included in seed"] }, satisfied: false, actual: "Required starter",
      action: "Keep this starter included to generate a complete application." });
  }
  if (!relationships.length) notes.push("This location is managed by the architecture. Change its owning architecture choice or example set in Configuration.");
  return { subject, description: node.description, relationships, notes, guidanceTitle: excludedParent ? "How to include this starter" : "Keep this starter in the design",
    technical: [{ code: "starter-required", message: reason ?? `Parent starter area ${excludedParent?.path} is excluded.` }] };
}
