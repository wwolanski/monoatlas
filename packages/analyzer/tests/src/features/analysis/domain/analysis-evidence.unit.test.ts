import { describe, expect, it } from "vitest";

import { analysisEvidenceData } from "#src/features/analysis/domain/analysis-evidence.js";

describe("analysis report identity", () => {
  it("drops volatile telemetry while retaining nested facts and order", () => {
    const edges = [{ path: "b.ts", cache: "policy" }, { path: "a.ts" }];
    const graph = Object.freeze({ cache: { hits: 17 }, edges });
    const report = Object.freeze({ graph, performance: { duration: 100 }, status: "partial", evidenceFingerprint: "prior" });
    expect(analysisEvidenceData(report)).toEqual({ graph: { edges }, status: "partial" });
    expect(graph.cache.hits).toBe(17);
    expect(analysisEvidenceData({ ...report, graph: { ...graph, edges: edges.toReversed() } }))
      .not.toEqual(analysisEvidenceData(report));
  });

  it("preserves absent and unavailable graph states", () => {
    expect(analysisEvidenceData({ status: "error", performance: {} })).toEqual({ status: "error" });
    expect(analysisEvidenceData({ graph: null })).toEqual({ graph: null });
  });
});
