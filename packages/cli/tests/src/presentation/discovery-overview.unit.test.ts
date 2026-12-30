import { describe, expect, it } from "vitest";

import { discoveryOverview, inspectionOverview, optionsOverview } from "#cli/presentation/discovery-overview.js";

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
    const fileSelection = { path: "src/file.ts", visible: false, tracked: false, reason: "gitignore" };
    const overview = inspectionOverview({
      context: { decisions: [{ id: "ui-style-integrity", value, source: "explicit" }], presets: [], rules: [] },
      uiContracts: [contract],
      fileSelection, selectionLimitations: ["limited selection"],
    });

    expect(overview.decisions).toEqual([{ id: "ui-style-integrity", value, source: "explicit" }]);
    expect(overview.uiContracts).toEqual([contract]);
    expect(overview.fileSelection).toEqual(fileSelection);
    expect(overview.selectionLimitations).toEqual(["limited selection"]);
  });

  it("keeps file selection evidence in the compact agent context overview", () => {
    const fileSelection = { path: "src/file.ts", visible: false, tracked: false, reason: "gitignore" };
    const overview = discoveryOverview("context", {
      apiVersion: "monoatlas.agent-context/v1", status: "found", fileSelection,
      selectionLimitations: ["selection unavailable"], owner: {}, verification: {},
    });

    expect(overview).toMatchObject({ fileSelection, selectionLimitations: ["selection unavailable"] });
  });

  it("keeps the implementation and a bounded signature list in context overviews", () => {
    const overloads = Array.from({ length: 10 }, (_, index) => ({
      signature: `function parse(value: ${index}): number;`, line: index + 1, column: 10,
    }));
    const declaration = { name: "parse", qualifiedName: "parse", path: "parser.ts", line: 11, overloads };
    const overview = discoveryOverview("context", {
      apiVersion: "monoatlas.agent-context/v1", status: "resolved", declaration, declarations: [declaration], owner: {}, verification: {},
    });
    expect(overview).toMatchObject({
      declaration: { line: 11, overloadCount: 10, overloads: overloads.slice(0, 8) },
      declarations: [{ line: 11, overloadCount: 10, overloads: overloads.slice(0, 8) }],
    });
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
