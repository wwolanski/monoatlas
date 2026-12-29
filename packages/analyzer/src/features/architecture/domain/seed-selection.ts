import { catalog } from "#src/features/architecture/domain/catalog-data.js";
import { resolveLibraryIntegrations } from "#src/features/architecture/domain/library-integrations.js";
import type { ArchitectureReferenceNode, DecisionArchitectureReferenceNode, ReferenceArchitecture } from "#src/features/architecture/domain/model.types.js";
import type { SeedSelection } from "#src/features/architecture/domain/seed-model.types.js";
import runtimes from "#src/features/architecture/domain/seed-runtime-catalog.json" with { type: "json" };

type SeedNode = Pick<ArchitectureReferenceNode, "nodeId" | "role" | "path" | "owner" | "contentKind" | "presence" | "seedSelection"> &
  Partial<Pick<ArchitectureReferenceNode, "kind" | "required">> & { provenance?: readonly { kind: string; id: string }[] };

/** The same example requirements govern the designer and the exported seed. */
export function getSeedExampleAvailability(id: string, reference: ReferenceArchitecture): { available: boolean; reasons: string[]; } {
  const definition = catalog.examples[id];
  if (!definition) return { available: false, reasons: [`Unknown seed example "${id}".`] };
  const reasons = [];
  for (const required of definition.requires ?? []) {
    if (!reference.extensionRecord.some((entry) => entry.id === required && entry.enabled)) reasons.push(`Enable ${required} for this feature.`);
  }
  for (const [decision, values] of Object.entries(definition.requiresDecisions ?? {})) {
    if (!reference.decisionRecord.some((entry) => entry.id === decision && entry.active && values.includes(entry.value))) reasons.push(`Select ${decision}=${values.join(" or ")} for this feature.`);
  }
  if (definition.integration && !resolveLibraryIntegrations(reference).some((entry) => entry.id === definition.integration)) {
    reasons.push(`Select the ${definition.integration} integration for this feature.`);
  }
  return { available: reasons.length === 0, reasons };
}

/** Project already-validated preferences without losing choices for inactive variants. */
export function selectActiveSeedSelection(
  reference: ReferenceArchitecture, selection: SeedSelection,
): { starters: boolean; storage: { readonly owner: string; readonly enabled: boolean }[]; excluded: { readonly nodeId: string; readonly owner: string; }[]; examples: { readonly id: string; readonly owner: string; }[]; } {
  const feature = reference.nodes.find((node) => node.role === "feature")?.owner;
  return {
    starters: selection.starters !== false,
    storage: (selection.storage ?? []).filter((entry) => entry.owner === feature),
    excluded: selection.excluded.filter((entry) => reference.nodes.some((node) =>
      node.nodeId === entry.nodeId && node.owner === entry.owner)),
    examples: selection.examples.filter((entry) => entry.owner === feature),
  };
}

/** Resolve generation dependencies against the active feature, not authored templates. */
export function getSeedGenerationRequirements(reference: ReferenceArchitecture): { node: DecisionArchitectureReferenceNode; message: string; }[] {
  const feature = reference.nodes.find((node) => node.role === "feature")?.owner;
  const platform = runtimes["react-vite"].requiredNodes.map((id) => {
    const node = reference.nodes.find((entry) => entry.nodeId === id);
    if (!node) throw new TypeError(`The React application needs seed node "${id}".`);
    return { node, message: `The React application requires base node "${id}".` };
  });
  return [...platform, ...(catalog.generationDependencies ?? []).filter((dependency) =>
    reference.extensionRecord.some((entry) => entry.id === dependency.when.extension && entry.enabled === dependency.when.enabled) &&
    reference.decisionRecord.some((entry) => entry.id === dependency.when.decision && entry.value === dependency.when.value && entry.active) &&
    Object.entries(dependency.when.requiresDecisions ?? {}).every(([id, values]) => reference.decisionRecord.some((entry) => entry.id === id && entry.active && values.includes(entry.value))))
    .map((dependency) => {
      const owner = dependency.requires.owner === "feature" ? feature : "repository";
      const node = reference.nodes.find((entry) => entry.nodeId === dependency.requires.nodeId && entry.owner === owner);
      if (!node) throw new TypeError(`Missing generation dependency "${dependency.requires.nodeId}" for "${owner}". ${dependency.message}`);
      return { node, message: dependency.message };
    })];
}

/** Null means this starter can be omitted. Architecture presence is a separate contract. */
export function getSeedExclusionReason(node: SeedNode, reference?: ReferenceArchitecture): string | null {
  if (["source", "features", "feature", "packages", "tests"].includes(node.role)) {
    return "Use paths and featureNames to choose roots and instances; required roots cannot be excluded.";
  }
  if (node.required || node.presence === "required") return `Required seed node "${node.nodeId}" cannot be excluded.`;
  if (runtimes["react-vite"].requiredNodes.includes(node.nodeId)) return `The React application requires base node "${node.nodeId}".`;
  if (node.contentKind === "example" || node.presence === "illustrative") return "Choose example sets with selection.examples; example nodes cannot be excluded individually.";
  if (reference) {
    const dependency = getSeedGenerationRequirements(reference).find(({ node: required }) => required.owner === node.owner &&
      (required.path === node.path || required.path.startsWith(`${node.path}/`)));
    if (dependency) return dependency.message;
  }
  const area = node.seedSelection === "area" && node.owner === "repository" &&
    (node.kind ?? "directory") === "directory" && node.contentKind === "structural";
  const file = node.seedSelection === "file" && node.kind === "file" && node.contentKind === "starter";
  if (!area && !file) {
    const decision = node.provenance?.findLast((origin) => origin.kind === "decision");
    return decision
      ? `Seed node "${node.nodeId}" is controlled by decision "${decision.id}". Change that architecture decision instead of excluding its generated boundary.`
      : `Seed node "${node.nodeId}" is controlled by the architecture. Seed exclusions only select declared independent starter areas and starter files.`;
  }
  return null;
}
