import {
  architectureDecisionCatalog,
  createReferenceArchitecture,
  getSeedExampleAvailability,
  type ArchitectureInput,
} from "@monoatlas/analyzer/architecture";

interface SeedExampleSelection {
  excluded: Array<{ nodeId: string; owner: string }>;
  examples: Array<{ id: string; owner: string }>;
  storage?: Array<{ owner: string; enabled: boolean }>;
  starters: boolean;
}

/** Reconcile only seed choices made invalid by an explicit architecture change. */
export function reconcileSeedSelections(
  architecture: ArchitectureInput,
  featureNames: readonly string[],
  selection: SeedExampleSelection,
): { selection: SeedExampleSelection; removed: string[] } {
  const unavailable = new Set<string>();
  for (const selected of selection.examples) {
    if (!featureNames.includes(selected.owner)) continue;
    try {
      const reference = createReferenceArchitecture({ architecture, featureName: selected.owner });
      if (!getSeedExampleAvailability(selected.id, reference).available) unavailable.add(`${selected.owner}:${selected.id}`);
    } catch {
      // Invalid in-progress feature names should keep the user's example choice intact.
    }
  }
  const removed = selection.examples.filter((selected) => unavailable.has(`${selected.owner}:${selected.id}`));
  const nextSelection = removed.length > 0
    ? {
      ...selection,
      examples: selection.examples.filter((selected) => !unavailable.has(`${selected.owner}:${selected.id}`)),
    }
    : selection;
  return {
    selection: nextSelection,
    removed: removed.map(({ id }) => architectureDecisionCatalog.examples[id]?.label ?? id),
  };
}
