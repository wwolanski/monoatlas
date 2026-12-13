/** Public feature boundaries, independent of module resolution and lint runtime. */
export function evaluateFeatureImportPolicy(
  { sourceOwner, targetOwner, sourcePublicApi = false, targetPublicApi = false }: { sourceOwner?: string | null; targetOwner?: string | null; sourcePublicApi?: boolean; targetPublicApi?: boolean },
): { ruleId: string; description: string; }[] {
  if (!targetOwner || targetOwner === "repository") return [];
  if (sourceOwner !== targetOwner && !targetPublicApi) return [{
    ruleId: "BOUNDARY-007",
    description: "Consume another feature through its public entrypoint; its internal files remain private.",
  }];
  if (sourceOwner === targetOwner && !sourcePublicApi && targetPublicApi) return [{
    ruleId: "BOUNDARY-016",
    description: "Within a feature, import directly from the internal owner instead of the feature's public entrypoint.",
  }];
  return [];
}
