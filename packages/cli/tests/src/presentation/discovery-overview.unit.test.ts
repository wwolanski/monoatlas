import { describe, expect, it } from "vitest";

import { inspectionOverview, optionsOverview } from "#cli/presentation/discovery-overview.js";

describe("options overview", () => {
  it("includes the shared structured UI decision schemas and explicit examples", () => {
    const overview = optionsOverview({ options: { decisions: [], extensions: [], presets: [] } });
    const structured = overview.structuredDecisions as Array<{ id: string; schema: unknown; example: unknown; selection: string }>;

    expect(structured.map(({ id }) => id)).toEqual(expect.arrayContaining([
      "ui-style-integrity", "ui-dom-contracts", "ui-presentation-policy", "ui-host-preferences", "typed-switch-exhaustiveness",
    ]));
    expect(structured.find(({ id }) => id === "ui-style-integrity")).toMatchObject({
      schema: expect.any(Object), example: expect.any(Object), selection: expect.stringContaining("explicit"),
    });
  });

  it("preserves configured structured values and owner-scoped contract inspection", () => {
    const value = { moduleExports: null, cascadeConflicts: true, customProperties: null };
    const contract = { owner: "business-unit:web:shell", kind: "attribute", name: "data-state", paths: ["src"], origin: { kind: "decision", id: "ui-dom-contracts" } };
    const overview = inspectionOverview({
      context: { decisions: [{ id: "ui-style-integrity", value, source: "explicit" }], presets: [], rules: [] },
      uiContracts: [contract],
    });

    expect(overview.decisions).toEqual([{ id: "ui-style-integrity", value, source: "explicit" }]);
    expect(overview.uiContracts).toEqual([contract]);
  });

  it("keeps typed switch options available for server and feature owners", () => {
    const server = optionsOverview({ owner: { kind: "application", applicationId: "api" }, scope: { kind: "application", applicationId: "api" },
      options: { apiVersion: "monoatlas.server-architecture-options/v1", decisions: [], extensions: [], presets: [] } });
    const serverDecisions = server.structuredDecisions as Array<{ id: string }>;
    expect(serverDecisions.map(({ id }) => id)).toEqual(["typed-switch-exhaustiveness"]);

    const feature = optionsOverview({ owner: { kind: "business-unit", applicationId: "web", unitId: "shell" }, scope: { kind: "business-unit", applicationId: "web", unitId: "shell" },
      options: { apiVersion: "monoatlas.client-architecture-options/v1", decisions: [], extensions: [], presets: [] } });
    expect(feature.owner).toEqual({ kind: "business-unit", applicationId: "web", unitId: "shell" });
    expect((feature.structuredDecisions as Array<{ id: string }>).some(({ id }) => id === "typed-switch-exhaustiveness")).toBe(true);
  });
});
