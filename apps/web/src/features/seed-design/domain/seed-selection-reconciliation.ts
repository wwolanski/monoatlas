import {
  architectureDecisionCatalog,
  createReferenceArchitecture,
  getSeedExclusionReason,
  getSeedExampleAvailability,
  type ArchitectureInput,
} from "@repoatlas/analyzer/architecture";

interface SeedExampleSelection {
  excluded: Array<{ nodeId: string; owner: string }>;
  examples: Array<{ id: string; owner: string }>;
}

/** Reconcile only seed choices made invalid by an explicit architecture change. */
export function reconcileSeedSelections(
  architecture: ArchitectureInput,
  featureNames: readonly string[],
  selection: SeedExampleSelection,
  previousArchitecture?: ArchitectureInput,
): { selection: SeedExampleSelection; removed: string[]; required: Array<{ label: string; reason: string }> } {
  const unavailable = new Set<string>();
  const newlyRequired = new Map<string, string>();
  const previousReferences = new Map<string, ReturnType<typeof createReferenceArchitecture>>();
  const nextReferences = new Map<string, ReturnType<typeof createReferenceArchitecture>>();
  const referenceFor = (source: ArchitectureInput | undefined, owner: string, cache: Map<string, ReturnType<typeof createReferenceArchitecture>>) => {
    if (!cache.has(owner)) cache.set(owner, createReferenceArchitecture({ architecture: source, featureName: owner }));
    return cache.get(owner)!;
  };
  for (const selected of selection.examples) {
    if (!featureNames.includes(selected.owner)) continue;
    try {
      const reference = createReferenceArchitecture({ architecture, featureName: selected.owner });
      if (!getSeedExampleAvailability(selected.id, reference).available) unavailable.add(`${selected.owner}:${selected.id}`);
    } catch {
      // Invalid in-progress feature names should keep the user's example choice intact.
    }
  }
  if (previousArchitecture) {
    for (const excluded of selection.excluded) {
      if (!featureNames.includes(excluded.owner)) continue;
      try {
        const previous = referenceFor(previousArchitecture, excluded.owner, previousReferences);
        const next = referenceFor(architecture, excluded.owner, nextReferences);
        const previousNode = previous.nodes.find((node) => node.nodeId === excluded.nodeId && node.owner === excluded.owner);
        const nextNode = next.nodes.find((node) => node.nodeId === excluded.nodeId && node.owner === excluded.owner);
        if (!previousNode || !nextNode || getSeedExclusionReason(previousNode, previous) !== null) continue;
        const reason = getSeedExclusionReason(nextNode, next);
        if (reason) newlyRequired.set(`${excluded.owner}:${excluded.nodeId}`, reason);
      } catch {
        // Invalid in-progress feature names should keep the user's exclusions intact.
      }
    }
  }
  const removed = selection.examples.filter((selected) => unavailable.has(`${selected.owner}:${selected.id}`));
  const removedExclusions = selection.excluded.filter(({ owner, nodeId }) => newlyRequired.has(`${owner}:${nodeId}`));
  const changed = removed.length > 0 || removedExclusions.length > 0;
  const nextSelection = changed
    ? {
      ...selection,
      examples: selection.examples.filter((selected) => !unavailable.has(`${selected.owner}:${selected.id}`)),
      excluded: selection.excluded.filter(({ owner, nodeId }) => !newlyRequired.has(`${owner}:${nodeId}`)),
    }
    : selection;
  return {
    selection: nextSelection,
    removed: removed.map(({ id }) => architectureDecisionCatalog.examples[id]?.label ?? id),
    required: removedExclusions.map(({ owner, nodeId }) => {
      const node = nextReferences.get(owner)?.nodes.find((entry) => entry.nodeId === nodeId && entry.owner === owner);
      return { label: `${node?.path ?? nodeId} (${owner})`, reason: newlyRequired.get(`${owner}:${nodeId}`)! };
    }),
  };
}
