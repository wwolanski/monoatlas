type ReportFields = Record<string, unknown>;

/** Performance and syntax-cache counters describe a run, not its conclusions. */
export function analysisEvidenceData(report: ReportFields): ReportFields {
  const { performance, evidenceFingerprint, ...evidence } = report;
  void performance;
  void evidenceFingerprint;
  if (!evidence.graph || typeof evidence.graph !== "object") return evidence;
  const fields: ReportFields = { ...evidence.graph };
  const { cache, ...graph } = fields;
  void cache;
  return { ...evidence, graph };
}
