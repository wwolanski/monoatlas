import { evaluateFeatureImportPolicy } from "#src/features/architecture/index.js";

/**
 * Adapt filesystem-resolved feature records to the pure owner-based policy.
 */
export function evaluateResolvedFeatureImportPolicy({
  sourceFeature,
  targetFeature,
  sourcePublicApi = false,
  targetPublicApi = false,
}: { sourceFeature?: { root: string } | null; targetFeature?: { root: string } | null; sourcePublicApi?: boolean; targetPublicApi?: boolean } = {}): { ruleId: string; description: string; }[] {
  return evaluateFeatureImportPolicy({
    sourceOwner: sourceFeature?.root ?? "repository",
    targetOwner: targetFeature?.root ?? "repository",
    sourcePublicApi,
    targetPublicApi,
  });
}
