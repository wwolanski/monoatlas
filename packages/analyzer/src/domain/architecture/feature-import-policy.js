/** Public feature boundaries, independent of module resolution and lint runtime. */
export function evaluateFeatureImportPolicy({ sourceOwner, targetOwner, sourcePublicApi = false, targetPublicApi = false }) {
  if (!targetOwner || targetOwner === "repository") return [];
  if (sourceOwner !== targetOwner && !targetPublicApi) return [{
    ruleId: "ARCH-007",
    description: "Consume another feature through its public entrypoint; its internal files remain private.",
  }];
  if (sourceOwner === targetOwner && !sourcePublicApi && targetPublicApi) return [{
    ruleId: "ARCH-020",
    description: "Within a feature, import directly from the internal owner instead of the feature's public entrypoint.",
  }];
  return [];
}
