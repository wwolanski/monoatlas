import { createHash } from "node:crypto";

import type { BoundOperation } from "#src/features/repository/composition/operations/operation.types.js";
import { openAnalysisCacheWith } from "#src/features/repository/infrastructure/observation/analysis-cache.js";
import { analysisSnapshot, cacheDigestWith } from "#src/features/repository/infrastructure/observation/analysis-snapshot.js";
import { computeAnalyzerSourceFingerprint, describeAnalyzerRuntimeWith } from "#src/features/repository/infrastructure/observation/analyzer-runtime.js";

export const openAnalysisCache: BoundOperation<typeof openAnalysisCacheWith> = openAnalysisCacheWith.bind(undefined, analysisSnapshot);
export const cacheDigest = cacheDigestWith.bind(undefined, createHash);
export const describeAnalyzerRuntime = describeAnalyzerRuntimeWith.bind(undefined, computeAnalyzerSourceFingerprint);
