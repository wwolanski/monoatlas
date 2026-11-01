/** Performance and syntax-cache counters describe a run, not its conclusions. */
export function analysisEvidenceData(report) {
  const { performance, evidenceFingerprint, ...evidence } = report;
  void performance; void evidenceFingerprint;
  if (!evidence.graph) return evidence;
  const { cache, ...graph } = evidence.graph;
  void cache;
  return { ...evidence, graph };
}
