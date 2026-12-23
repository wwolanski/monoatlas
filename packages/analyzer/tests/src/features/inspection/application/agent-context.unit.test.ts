import { describe, expect, it } from "vitest";

import { queryAgentContext } from "#src/features/inspection/application/query-agent-context.js";

const declarations = [
  { name: "CatalogSyncStore", qualifiedName: "CatalogSyncStore", path: "server/src/modules/library/application/ports/catalog-sync.types.ts", line: 22, kind: "interface" },
  { name: "CatalogSyncStore", qualifiedName: "Legacy.CatalogSyncStore", path: "server/src/modules/legacy/catalog-sync.types.ts", line: 4, kind: "interface" },
];

type DetailedAgentContext = Extract<ReturnType<typeof queryAgentContext>, { readonly boundary: unknown }>;

function detailedContext(result: ReturnType<typeof queryAgentContext>): DetailedAgentContext {
  if (!("boundary" in result)) throw new Error("Expected a detailed agent context result.");
  return result;
}

describe("queryAgentContext", () => {
  it("returns candidates when a symbol name is ambiguous", () => {
    const result = queryAgentContext({ symbol: "CatalogSyncStore", declarations,
      selectionLimitations: ["Symbol lookup is limited to automatically selected source files."] });
    if (!("candidates" in result)) throw new Error("Expected ambiguous declaration candidates.");

    expect(result.status).toBe("ambiguous");
    expect(result.candidates).toHaveLength(2);
    expect(result.limitations).toContain("Symbol lookup is limited to automatically selected source files.");
  });

  it("retains an excluded exact path decision and its selection limitation in resolved context", () => {
    const fileSelection = { path: "src/generated.ts", visible: false, tracked: false, reason: "gitignore" as const,
      rule: { path: ".gitignore", line: 2, pattern: "generated.ts" } };
    const result = detailedContext(queryAgentContext({ target: "src/generated.ts", fileSelection,
      selectionLimitations: ["The explicitly queried path is excluded from automatic discovery."],
      inspection: { status: "declared", path: "src/generated.ts", owner: null, scope: { kind: "repository" } } }));
    expect(result.fileSelection).toEqual(fileSelection);
    expect(result.limitations).toContain("The explicitly queried path is excluded from automatic discovery.");
  });

  it("returns compact owner policy, importer and test context for a qualified symbol", () => {
    const result = detailedContext(queryAgentContext({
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
    }));

    expect(result.status).toBe("resolved");
    if (!result.owner || !result.declaration || !result.consumerEvidence[0] || !result.boundary.context) {
      throw new Error("Expected a fully resolved agent context.");
    }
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
    const result = detailedContext(queryAgentContext({
      target: "src/feature.ts",
      declarations: [declarations[0]],
      inspection: { status: "unmanaged", path: "src/feature.ts", boundaryPath: null },
    }));

    expect(result.status).toBe("unmanaged");
    if (!result.owner) throw new Error("Expected an owner summary for a path inspection.");
    expect(result.declarations).toEqual([declarations[0]]);
    expect(result.owner.owner).toBeNull();
  });

  it("projects only rules declared by the selected architecture node", () => {
    const result = detailedContext(queryAgentContext({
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
    }));

    expect(result.verification.applicableRules.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-040"]);
    if (!result.verification.coverage) throw new Error("Expected projected control coverage.");
    expect(result.verification.coverage.rules.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-040"]);
  });

  it("separates unresolved activation and keeps an excepted rule distinct from a finding", () => {
    const report = detailedContext(queryAgentContext({ target: "src/card.tsx", inspection: {
      context: { rules: ["applicable", "unresolved", "other-layer"] },
      ruleApplications: [
        { ruleId: "applicable", applicability: "applicable", controls: { enabled: true, severity: "error" } },
        { ruleId: "unresolved", applicability: "unknown", origins: [{ kind: "registry" }],
          unresolvedInputs: [{ path: "architecture" }] },
        { ruleId: "other-layer", applicability: "out-of-scope" },
      ],
      coverage: { rules: [{ ruleId: "applicable", configuration: { excepted: true } }] },
    } }));
    expect(report.verification.applicableRules).toEqual([expect.objectContaining({ ruleId: "applicable", excepted: true })]);
    expect(report.verification.unresolvedRules).toEqual([expect.objectContaining({ ruleId: "unresolved",
      unresolvedInputs: [{ path: "architecture" }], reason: expect.stringContaining("Only a catalog entry") })]);
    if (!report.boundary.context) throw new Error("Expected the declared rule context.");
    expect(report.boundary.context.rules).toEqual(["applicable", "unresolved"]);
    expect(report.verification.status).toBe("not-run");
  });

  it("returns the composition binding when queried through its port, operation, adapter or composition", () => {
    const portPath = "server/src/modules/library/application/ports/catalog-sync.types.ts";
    const applicationPath = "server/src/modules/library/application/catalog-sync.ts";
    const adapterPath = "server/src/modules/library/infrastructure/adapters/postgres-catalog.ts";
    const compositionPath = "server/src/modules/library/composition/catalog-sync.ts";
    const ids = {
      port: "library::port#CatalogSyncStore",
      application: "library::application#syncCatalog",
      adapter: "library::adapter#createPostgresCatalogSyncStore",
      composition: "library::composition#configureCatalogSync",
    };
    const graph = {
      status: "observed",
      symbols: [
        { id: ids.port, owner: "library", file: portPath, name: "CatalogSyncStore", responsibilities: ["outbound-port"], location: { file: portPath, line: 2 } },
        { id: ids.application, owner: "library", file: applicationPath, name: "syncCatalog", responsibilities: ["application-entry"], location: { file: applicationPath, line: 4 } },
        { id: ids.adapter, owner: "library", file: adapterPath, name: "createPostgresCatalogSyncStore", responsibilities: ["outbound-adapter"], location: { file: adapterPath, line: 5 } },
        { id: ids.composition, owner: "library", file: compositionPath, name: "configureCatalogSync", responsibilities: ["composition"], location: { file: compositionPath, line: 8 } },
      ],
      relations: [
        { kind: "use", source: ids.application, target: ids.port, location: { file: applicationPath, line: 4 }, provenance: "typed-application-parameter", recognition: "recognized" },
        { kind: "implementation", source: ids.adapter, target: ids.port, location: { file: adapterPath, line: 5 }, provenance: "explicit-port-type", recognition: "recognized" },
        { kind: "composition", source: ids.composition, target: ids.application, location: { file: compositionPath, line: 8 }, provenance: "direct-application-factory-call", recognition: "recognized" },
      ],
      bindings: [{ owner: "library", composition: ids.composition, operation: ids.application, parameter: 0,
        dependency: "store", ports: [ids.port], location: { file: compositionPath, line: 8, column: 43 }, status: "bound",
        candidates: [{ kind: "adapter", symbolId: ids.adapter, location: { file: compositionPath, line: 8, column: 50 } }] }],
      adapterPoints: [{ symbolId: ids.adapter, ports: [ids.port], file: adapterPath, name: "createPostgresCatalogSyncStore", location: { file: adapterPath, line: 5 }, status: "declared" }],
      unknown: [],
    };
    const resolve = (targetPath: string): DetailedAgentContext => detailedContext(queryAgentContext({ target: targetPath, declarations: [
      { name: "CatalogSyncStore", qualifiedName: "CatalogSyncStore", path: portPath, line: 2, kind: "interface" },
      { name: "syncCatalog", qualifiedName: "syncCatalog", path: applicationPath, line: 4, kind: "function" },
      { name: "createPostgresCatalogSyncStore", qualifiedName: "createPostgresCatalogSyncStore", path: adapterPath, line: 5, kind: "function" },
      { name: "configureCatalogSync", qualifiedName: "configureCatalogSync", path: compositionPath, line: 7, kind: "function" },
    ], inspection: { status: "declared", path: targetPath, boundaryPath: "server/src/modules/library", applicationId: "api", unitId: "library",
      context: { rules: [], decisions: [], reviews: [], flows: [], policies: [] }, ruleApplications: [], coverage: { rules: [] } }, portsAndAdapters: graph }));

    const fileContext = detailedContext(queryAgentContext({ target: portPath, declarations: [], portsAndAdapters: graph }));
    expect(fileContext.portsAndAdapters.symbols.map(({ id }) => id)).toContain(ids.port);
    for (const path of [portPath, applicationPath, adapterPath, compositionPath]) {
      const report = resolve(path);
      expect(report.portsAndAdapters.bindings).toEqual([expect.objectContaining({
        composition: ids.composition,
        operation: ids.application,
        dependency: "store",
        ports: [ids.port],
        status: "bound",
      })]);
      expect(report.portsAndAdapters.symbols.map(({ id }) => id)).toEqual(expect.arrayContaining(Object.values(ids)));
    }
  });
});
