import { describe, expect, it } from "vitest";

import { analysisOverview, outputStyleObservations } from "#cli/presentation/diagnostics.js";

describe("analysis report overview", () => {
  it("includes informational style observations and their evidence", () => {
    const styles = [{ kind: "stylesheet-importers", path: "src/ui.module.css", coverage: "unknown", unknown: ["dynamic import"] }];
    const styleEvidence = [{ owner: "application:web", reason: "dynamic stylesheet loading" }];
    const overview = analysisOverview({ styles, styleEvidence });

    expect(overview.styles).toEqual(styles);
    expect(overview.styleEvidence).toEqual(styleEvidence);
  });

  it("renders importer paths and unknown coverage while keeping preview and full limits", () => {
    const styles = [
      { kind: "stylesheet-importers", path: "src/ui.module.css", owner: "application:web", importEdges: 2,
        importers: ["src/App.tsx", "src/Card.tsx"], coverage: "unknown", unknown: ["dynamic import is unresolved"] },
      { kind: "contract-candidate", name: "data-state", contractKind: "attribute", coverage: "observed", unknown: [] },
    ];
    const preview: string[] = [];
    outputStyleObservations({ styles, styleEvidence: [], limit: 1, write: (line) => preview.push(line) });
    expect(preview.join("\n")).toContain("2 import edges");
    expect(preview.join("\n")).toContain("src/App.tsx, src/Card.tsx");
    expect(preview.join("\n")).toContain("dynamic import is unresolved");
    expect(preview.join("\n")).toContain("Showing 1 of 2 style observations");

    const full: string[] = [];
    outputStyleObservations({ styles, limit: Infinity, write: (line) => full.push(line) });
    expect(full.join("\n")).toContain("data-state");
    expect(full.some((line) => line.startsWith("Showing"))).toBe(false);
  });
});
