import { evaluateFeatureImportPolicy } from "#src/features/architecture/domain/feature-import-policy.js";

/**
 * Adapt filesystem-resolved feature records to the pure owner-based policy.
 */
export function evaluateResolvedFeatureImportPolicy({
  sourceFeature,
  targetFeature,
  sourcePublicApi = false,
  targetPublicApi = false,
} = {}) {
  return evaluateFeatureImportPolicy({
    sourceOwner: sourceFeature?.root ?? "repository",
    targetOwner: targetFeature?.root ?? "repository",
    sourcePublicApi,
    targetPublicApi,
  });
}
