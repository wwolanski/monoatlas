import { describe, expect, it } from "vitest";

import { queryAgentContext } from "#src/application/inspection/query-agent-context.js";

const declarations = [
  { name: "CatalogSyncStore", qualifiedName: "CatalogSyncStore", path: "server/src/modules/library/application/ports/catalog-sync.types.ts", line: 22, kind: "interface" },
  { name: "CatalogSyncStore", qualifiedName: "Legacy.CatalogSyncStore", path: "server/src/modules/legacy/catalog-sync.types.ts", line: 4, kind: "interface" },
];

describe("queryAgentContext", () => {
  it("returns candidates when a symbol name is ambiguous", () => {
    const result = queryAgentContext({ symbol: "CatalogSyncStore", declarations });

    expect(result.status).toBe("ambiguous");
    expect(result.candidates).toHaveLength(2);
  });

  it("returns compact owner policy, importer and test context for a qualified symbol", () => {
    const result = queryAgentContext({
      target: "server/src/modules/legacy/catalog-sync.types.ts",
      symbol: "Legacy.CatalogSyncStore",
      declarations,
      inspection: {
        status: "declared",
        owner: { kind: "business-unit", applicationId: "api", unitId: "library" },
        scope: { kind: "business-unit", applicationId: "api", unitId: "library" },
        applicationId: "api",
        unitId: "library",
        role: "application",
        boundaryPath: "server/src/modules/library",
        node: { module: "application", role: "application" },
        context: { rules: ["BOUNDARY-040"], decisions: [], reviews: [], flows: [], policies: [] },
        ruleApplications: [{ ruleId: "BOUNDARY-040", summary: "Ports must not depend on application implementation.", applicability: "applicable", controls: { enabled: true, severity: "error" } }],
      },
      importers: [{ path: "server/src/modules/library/application/catalog-sync-service.ts", importedName: "CatalogSyncStore", evidence: "named-import" }],
      tests: [{ path: "server/tests/unit/catalog-sync-service.unit.test.ts" }],
    });

    expect(result.status).toBe("resolved");
    expect(result.declaration).toMatchObject({ name: "CatalogSyncStore", line: 4 });
    expect(result.owner.unitId).toBe("library");
    expect(result.boundary.module).toBe("application");
    expect(result.boundary.context.rules).toEqual(["BOUNDARY-040"]);
    expect(result.consumers).toEqual(["server/src/modules/library/application/catalog-sync-service.ts"]);
    expect(result.consumerEvidence[0].evidence).toBe("named-import");
    expect(result.verification.relatedTests).toEqual(["server/tests/unit/catalog-sync-service.unit.test.ts"]);
    expect(result.verification.status).toBe("not-run");
    expect(result.limitations[0]).toMatch(/does not establish runtime calls/);
  });

  it("lists declarations for a path query and preserves unmanaged ownership", () => {
    const result = queryAgentContext({
      target: "src/feature.ts",
      declarations: [declarations[0]],
      inspection: { status: "unmanaged", path: "src/feature.ts", boundaryPath: null },
    });

    expect(result.status).toBe("unmanaged");
    expect(result.declarations).toEqual([declarations[0]]);
    expect(result.owner.owner).toBeNull();
  });

  it("projects only rules declared by the selected architecture node", () => {
    const result = queryAgentContext({
      target: "src/feature.ts",
      declarations: [declarations[0]],
      inspection: {
        status: "declared",
        path: "src/feature.ts",
        context: { rules: ["BOUNDARY-040"], decisions: [], reviews: [], flows: [], policies: [] },
        ruleApplications: [
          { ruleId: "BOUNDARY-040", applicability: "applicable" },
          { ruleId: "API-002", applicability: "applicable" },
        ],
        coverage: { rules: [
          { ruleId: "BOUNDARY-040", status: "covered" },
          { ruleId: "API-002", status: "covered" },
        ] },
      },
    });

    expect(result.verification.applicableRules.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-040"]);
    expect(result.verification.coverage.rules.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-040"]);
  });

  it("separates unresolved activation and keeps an excepted rule distinct from a finding", () => {
    const report = queryAgentContext({ target: "src/card.tsx", inspection: {
      context: { rules: ["applicable", "unresolved", "other-layer"] },
      ruleApplications: [
        { ruleId: "applicable", applicability: "applicable", controls: { enabled: true, severity: "error" } },
        { ruleId: "unresolved", applicability: "unknown", origins: [{ kind: "registry" }],
          unresolvedInputs: [{ path: "architecture" }] },
        { ruleId: "other-layer", applicability: "out-of-scope" },
      ],
      coverage: { rules: [{ ruleId: "applicable", configuration: { excepted: true } }] },
    } });
    expect(report.verification.applicableRules).toEqual([expect.objectContaining({ ruleId: "applicable", excepted: true })]);
    expect(report.verification.unresolvedRules).toEqual([expect.objectContaining({ ruleId: "unresolved",
      unresolvedInputs: [{ path: "architecture" }], reason: expect.stringContaining("Only a catalog entry") })]);
    expect(report.boundary.context.rules).toEqual(["applicable", "unresolved"]);
    expect(report.verification.status).toBe("not-run");
  });
});
