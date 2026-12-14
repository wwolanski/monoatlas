import { describe, expect, it } from "vitest";

import { evaluateServerArchitecture, serverRuleApplications } from "#src/features/architecture/domain/server-boundary-contract.js";
import { serverConfig } from "#tests/support/mutable-server-config.js";
import { resolveRepositoryModel, validateRepositoryModelConfig } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";


function serverApplication(config: Parameters<typeof resolveRepositoryModel>[0]) {
  const app = resolveRepositoryModel(config).applications[0];
  const architecture = app.architecture;
  if (!architecture || !("modules" in architecture)) throw new Error("Missing server architecture");
  if (!app.paths.shared) throw new Error("Missing shared server path");
  return { ...app, paths: { ...app.paths, shared: app.paths.shared }, architecture, roles: architecture.layers };
}

function fixture(ports = true, units = ["orders", "billing"]) {
  const config = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units }], packages: [], unmanaged: [] });
  config.applications.api.architecture = serverConfig({ units, portsAndAdapters: ports });
  return { config, app: serverApplication(config) };
}
const root = "services/api/src/modules";
const file = (value: string) => `${root}/${value}.ts`;
const edge = (source: string, target: string, extra: Record<string, unknown> = {}) => ({ path: file(source), sourceTarget: file(target), status: "resolved", kind: "type", runtime: "erased", specifier: "./target.js", line: 1, column: 1, ...extra });
type Edge = { path: string; host?: string; specifier?: string; form?: string; sourceTarget?: string; status: string };
const evaluate = (edges: Edge[], ports = true, options: Record<string, unknown> = {}) => evaluateServerArchitecture({ application: fixture(ports).app, graph: { edges }, ...options });
const codes = (edges: Edge[], ports = true, options: Record<string, unknown> = {}) => evaluate(edges, ports, options).findings.map(({ ruleId }) => ruleId);

describe("server role boundary contract", () => {
  it.each([false, true])("tracks public composition with ports enabled = %s", ports => {
    const entry = edge("orders/index", "orders/composition/checkout", {
      form: "re-export", importedNames: ["checkout"], host: "node",
    });
    const operation = (name: string, call: number) => edge("orders/composition/checkout", "orders/infrastructure/" + name, {
      host: "node", form: "import", kind: "value", runtime: "value",
      surface: [{ exported: "checkout", imported: name, relation: "operation", line: 4, column: 1, call }],
    });
    const calls = [operation("save", 12), operation("notify", 20)];
    expect(codes([entry, ...calls], ports).filter(id => id.startsWith("API-0"))).toEqual(["API-025"]);
    expect(codes([entry, calls[0], { ...calls[1], host: "browser" }], ports)).not.toContain("API-025");
    const delegated = edge("orders/composition/checkout", "orders/infrastructure/save", {
      host: "node", form: "import", surface: [
        { exported: "checkout", imported: "save", relation: "delegate", line: 4, column: 1 },
        { exported: "checkout", imported: "save", relation: "signature", line: 4, column: 1 },
      ],
    });
    const leaks = evaluate([entry, delegated], ports).findings.filter(item => item.ruleId === "API-001");
    expect(leaks).toHaveLength(1);
    expect(leaks[0].details).toContain("orders/composition/checkout.ts:4");
    expect(leaks[0].details).toContain("orders/infrastructure/save.ts");
  });

  it("checks all members of recursive public contracts and keeps value cycles uncertain", () => {
    const entry = edge("orders/index", "orders/domain/order", { form: "re-export", importedNames: ["Order"] });
    const member = (from: string, to: string, exported: string, imported: string, relation = "signature") =>
      edge("orders/" + from, "orders/" + to, {
        form: "import", surface: [{ exported, imported, relation, line: 2, column: 1 }],
      });
    const cycle = (relation: string) => [
      member("domain/order", "domain/item", "Order", "Item", relation),
      member("domain/item", "domain/order", "Item", "Order", relation),
    ];
    const recursive = [entry, ...cycle("signature")];
    expect(evaluate(recursive).unknown.some(item => "ruleId" in item && item.ruleId === "API-001")).toBe(false);
    expect(codes(recursive)).not.toContain("API-001");
    expect(codes([...recursive, member("domain/item", "infrastructure/db", "Item", "Row")])).toContain("API-001");
    expect(evaluate([entry, ...cycle("delegate")]).unknown.some(item => "ruleId" in item && item.ruleId === "API-001")).toBe(true);
  });

  it("merges graph and specifier evidence while preserving separate exports and adapter privacy", () => {
    const edges = ["infrastructure/adapters/db-adapter", "infrastructure/db"].map((source, index) =>
      edge("orders/index", "orders/" + source, { form: "re-export", importedNames: ["db"], line: index + 1 }));
    const effects = edges.map((item, index) => ({ path: item.path, dependencyForm: "re-export", line: index + 1,
      column: 20, dependencyPath: item.sourceTarget, dependencySpecifier: item.specifier }));
    const { findings } = evaluate(edges, true, { effects });
    expect(findings.filter(item => item.ruleId === "API-001").map(item => item.line)).toEqual([1, 2]);
    expect(findings.filter(item => item.ruleId === "BOUNDARY-042")).toHaveLength(1);
    expect(codes(edges, false, { effects })).toEqual(["API-001", "API-001"]);
  });
  it("does not require artificial port or adapter declarations for pure modules", () => {
    expect(evaluate([])).toEqual({ findings: [], unknown: [] });
    expect(codes([edge("orders/application/run", "orders/domain/order")])).toEqual([]);
  });
  it("evaluates root-owned module boundaries without claiming nested workspace edges", () => {
    const application = serverApplication(repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
      servers: [{ id: "api", workspaceId: "api", root: ".", units: ["orders", "billing"] }] }));
    const rootEdge = { path: "src/modules/orders/domain/order.ts", sourceTarget: "src/modules/orders/application/order.ts",
      status: "resolved", kind: "type", runtime: "erased", fromWorkspaceId: "api", toWorkspaceId: "api" };
    const sharedEdge = { path: "src/shared/logger.ts", sourceTarget: "src/modules/orders/domain/order.ts",
      status: "resolved", kind: "type", runtime: "erased", fromWorkspaceId: "api", toWorkspaceId: "api" };
    const nestedEdge = { path: "src/modules/orders/foreign/domain/order.ts",
      sourceTarget: "src/modules/orders/foreign/application/order.ts", status: "resolved", kind: "value", runtime: "value",
      fromWorkspaceId: "child", toWorkspaceId: "child",
      fromOwner: { kind: "application", applicationId: "child", workspaceId: "child" },
      toOwner: { kind: "application", applicationId: "child", workspaceId: "child" } };
    const intoNestedUnit = { path: "src/modules/orders/domain/import-nested.ts",
      sourceTarget: "src/modules/billing/foreign/domain/order.ts", status: "resolved", kind: "value", runtime: "value",
      fromWorkspaceId: "api", toWorkspaceId: "child",
      fromOwner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" },
      toOwner: { kind: "application", applicationId: "child", workspaceId: "child" } };
    const returnFromBilling = { path: "src/modules/billing/domain/import-orders.ts",
      sourceTarget: "src/modules/orders/domain/order.ts", status: "resolved", kind: "value", runtime: "value",
      fromWorkspaceId: "api", toWorkspaceId: "api",
      fromOwner: { kind: "business-unit", applicationId: "api", unitId: "billing", workspaceId: "api" },
      toOwner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" } };

    const result = evaluateServerArchitecture({ application, graph: { edges: [rootEdge, sharedEdge, nestedEdge, intoNestedUnit, returnFromBilling] } });
    expect(result.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "BOUNDARY-001", path: rootEdge.path }),
      expect.objectContaining({ ruleId: "BOUNDARY-052", path: sharedEdge.path }),
    ]));
    expect(result.findings.some(({ path }) => path === nestedEdge.path)).toBe(false);
    expect(result.findings.some(({ ruleId, path }) => ruleId === "BOUNDARY-007" && path === intoNestedUnit.path)).toBe(false);
    expect(result.findings.some(({ ruleId }) => ruleId === "DEPS-005")).toBe(false);
    expect(result.unknown).toEqual([]);
  });
  it.each([
    ["orders/domain/a", "orders/application/b", "BOUNDARY-001"],
    ["orders/domain/a", "orders/infrastructure/b", "BOUNDARY-002"],
    ["orders/application/a", "orders/infrastructure/b", "BOUNDARY-004"],
    ["orders/presentation/a", "orders/infrastructure/b", "BOUNDARY-047"],
    ["orders/infrastructure/a", "orders/presentation/b", "BOUNDARY-048"],
    ["orders/domain/a", "orders/presentation/b", "BOUNDARY-054"],
    ["orders/application/a", "orders/presentation/b", "BOUNDARY-055"],
    ["orders/application/a", "orders/composition/b", "BOUNDARY-013"],
    ["orders/application/a", "billing/domain/b", "BOUNDARY-007"],
    ["orders/application/a", "billing/infrastructure/b", "BOUNDARY-008"],
    ["orders/infrastructure/a", "orders/application/b", "BOUNDARY-039"],
    ["orders/application/ports/repository", "orders/application/run", "BOUNDARY-040"],
    ["orders/infrastructure/storage/client", "orders/application/ports/repository", "BOUNDARY-041"],
    ["orders/application/a", "orders/infrastructure/adapters/db", "BOUNDARY-042"],
  ])("evaluates %s -> %s as %s", (source, target, ruleId) => {
    expect(codes([edge(source, target)])).toContain(ruleId);
  });
  it("keeps ports off separate from stable layer boundaries", () => {
    const edges = [edge("orders/application/a", "orders/infrastructure/adapters/db"), edge("orders/infrastructure/storage/client", "orders/application/run")];
    expect(codes(edges, false)).toContain("BOUNDARY-004");
    expect(codes(edges, false)).not.toEqual(expect.arrayContaining(["BOUNDARY-039", "BOUNDARY-041", "BOUNDARY-042"]));
    expect(serverRuleApplications(fixture(false).app).some(({ ruleId }) => ruleId === "API-006")).toBe(false);
  });
  it("checks directional module dependencies and source placement without changing a sibling's flat contract", () => {
    const { config } = fixture();
    config.applications.api.architecture.modules.orders.portsAndAdaptersLayout = "directional";
    const application = serverApplication(config);
    const edges = [
      edge("orders/infrastructure/adapters/in/console", "orders/application/ports/in/place-order"),
      edge("orders/infrastructure/adapters/in/wrong-port", "orders/application/ports/out/repository"),
      edge("orders/infrastructure/adapters/in/wrong-adapter", "orders/infrastructure/adapters/out/database"),
      edge("orders/application/ports/in/wrong-implementation", "orders/application/place-order"),
      edge("orders/application/ports/out/wrong-port", "orders/application/ports/in/place-order"),
      edge("billing/infrastructure/adapters/in/console", "billing/application/ports/out/repository"),
    ];
    const unclassified = file("orders/application/ports/legacy-port");
    const flat = file("billing/application/ports/existing-port");
    const { findings } = evaluateServerArchitecture({ application, graph: { edges }, files: [unclassified, flat] });
    expect(findings.map(({ path, ruleId }) => [path, ruleId])).toEqual([
      [edges[1].path, "BOUNDARY-059"], [edges[2].path, "BOUNDARY-060"],
      [edges[3].path, "BOUNDARY-061"], [edges[4].path, "BOUNDARY-062"],
      [unclassified, "STRUCTURE-008"],
    ]);
    expect(serverRuleApplications(application).filter(({ ruleId }) => ruleId === "API-010"))
      .toMatchObject([{ paths: [`${root}/orders/infrastructure/adapters/in`],
        repositoryScope: { unitId: "orders" } }]);
  });
  it("checks source filenames in flat and directional boundaries only for opted-in modules", () => {
    const { config } = fixture();
    config.applications.api.architecture.modules.orders.portsAndAdaptersLayout = "directional";
    config.applications.api.architecture.modules.billing = { portsAndAdapters: false };
    const application = serverApplication(config);
    const badPort = file("orders/application/ports/in/nested/place-order");
    const badAdapter = file("orders/infrastructure/adapters/out/postgres");
    const goodPort = file("orders/application/ports/in/place-order-port.types");
    const goodAdapter = file("orders/infrastructure/adapters/out/postgres-adapter");
    const unselected = file("billing/application/ports/existing");
    const files = [badPort, badAdapter, goodPort, goodAdapter, unselected];
    const findings = evaluateServerArchitecture({ application, graph: { edges: [] }, files }).findings;
    expect(findings.map(({ path, ruleId }) => [path, ruleId])).toEqual([
      [badPort, "STRUCTURE-009"], [badAdapter, "STRUCTURE-010"],
    ]);
    expect(evaluateServerArchitecture({ application: fixture().app, graph: { edges: [] },
      files: [unselected] }).findings).toMatchObject([{ path: unselected, ruleId: "STRUCTURE-009" }]);
  });
  it("activates module cycle checking only when distinct modules can form a cycle", () => {
    for (const units of [[], ["orders"]]) {
      expect(serverRuleApplications(fixture(true, units).app).some(({ ruleId }) => ruleId === "DEPS-005")).toBe(false);
    }
    expect(serverRuleApplications(fixture(true, ["orders", "billing"]).app).some(({ ruleId }) => ruleId === "DEPS-005")).toBe(true);
  });
  it("allows module imports through index.ts and restricts HTTP registration imports", () => {
    const adapter = "orders/infrastructure/adapters/provider";
    const provider = "billing/index";
    expect(codes([edge(adapter, provider, { importedNames: ["chargeOrder", "Invoice"] })])).toEqual([]);
    expect(codes([edge(adapter, provider, { importedNames: ["anything"] })], false)).toEqual([]);
    expect(codes([edge(adapter, "billing/application/index", { importedNames: ["chargeOrder"] })])).toEqual(["BOUNDARY-007"]);
    expect(codes([edge("orders/application/run", provider, { importedNames: ["chargeOrder"] })])).toEqual([]);
    expect(codes([edge(adapter, "billing/register-http", { importedNames: ["default"] })])).toEqual(["BOUNDARY-051"]);
    expect(codes([edge("orders/composition/create", "orders/index", { importedNames: ["placeOrder"] })])).toEqual(["BOUNDARY-016"]);
    expect(codes([edge(adapter, "billing/register-http", { path: "services/api/src/app/assembly/build-app.ts", importedNames: ["default"] })])).toEqual([]);
    expect(codes([edge("orders/infrastructure/adapters/provider", "billing/infrastructure/adapters/db")])).toEqual(expect.arrayContaining(["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-042"]));
    expect(codes([edge("orders/composition/create", "orders/infrastructure/adapters/db")])).toEqual([]);
  });
  it("prevents a module public entry from re-exporting HTTP registration", () => {
    const reexport = edge("billing/index", "billing/register-http", { form: "re-export", kind: "value", runtime: "value" });
    expect(codes([reexport])).toEqual(["BOUNDARY-051", "BOUNDARY-057"]);
  });
  it("prevents a public entry from exposing HTTP registration through a recognized re-export chain", () => {
    const app = fixture().app;
    const index = "services/api/src/modules/billing/index.ts";
    const result = evaluateServerArchitecture({ application: app, graph: { edges: [] }, effects: [{
      path: index, line: 4, column: 1, dependencyForm: "re-export",
      dependencyPath: "services/api/src/modules/billing/register-http.ts",
    }] });
    expect(result.findings).toContainEqual(expect.objectContaining({ ruleId: "BOUNDARY-057", path: index }));
  });
  it("requires each declared HTTP registration file to exist", () => {
    const app = fixture().app;
    Object.assign(app.architecture, { fastify: { modules: { orders: "src/modules/orders/register-http.ts" } } });
    expect(evaluateServerArchitecture({ application: app, graph: { edges: [] }, files: [] }).findings)
      .toContainEqual(expect.objectContaining({ ruleId: "BOUNDARY-058", path: "services/api/src/modules/orders/register-http.ts" }));
    expect(evaluateServerArchitecture({ application: app, graph: { edges: [] },
      files: ["services/api/src/modules/orders/register-http.ts"] }).findings).toEqual([]);
    const ignored = evaluateServerArchitecture({ application: app, graph: { edges: [] }, files: [],
      ignored: ["services/api/src/modules/orders/register-http.ts"] });
    expect(ignored.findings).toEqual([]);
    expect(ignored.unknown).toContainEqual(expect.objectContaining({ ruleId: "BOUNDARY-058" }));
  });
  it("resolves HTTP registration presence under a dot-root application", () => {
    const config = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: ".", units: ["orders"] }], packages: [], unmanaged: [] });
    const application = serverApplication(config);
    Object.assign(application.architecture, { fastify: { modules: { orders: "src/modules/orders/register-http.ts" } } });
    expect(evaluateServerArchitecture({ application, graph: { edges: [] },
      files: ["src/modules/orders/register-http.ts"] }).findings).toEqual([]);
  });
  it("allows only own classified tests to access concrete adapters", () => {
    expect(codes([edge("orders/a.test", "orders/infrastructure/adapters/db", { testOnly: true })], true,
      { testOwners: { [file("orders/a.test")]: "orders" } })).toEqual([]);
    expect(codes([edge("billing/a.test", "orders/infrastructure/adapters/db", { testOnly: true })], true,
      { testOwners: { [file("billing/a.test")]: "billing" } })).toEqual(expect.arrayContaining(["TEST-001", "BOUNDARY-042"]));
  });
  it("keeps external colocated tests outside physical module ownership", () => {
    const test = edge("orders/tests/acceptance/a.test", "orders/infrastructure/adapters/db", { testOnly: true });
    expect(codes([test], true, { testOwners: { [test.path]: null } })).toEqual(["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-042"]);
  });
  it("uses observed test paths for imports as well as effects", () => {
    const test = edge("orders/domain/a.test", "orders/infrastructure/adapters/db");
    expect(codes([test], true, { testPaths: [test.path], testOwners: { [test.path]: "orders" } })).toEqual([]);
  });
  it("recognizes framework types and reexports without inferring wrapper behavior", () => {
    const dependency = { path: file("orders/application/run"), specifier: "fastify", status: "resolved", kind: "type" };
    expect(codes([dependency])).toEqual(["BOUNDARY-036"]);
    expect(codes([{ ...dependency, path: file("orders/domain/order") }])).toEqual(["BOUNDARY-012"]);
    expect(codes([{ ...dependency, path: file("orders/domain/order"), specifier: "react" }])).toEqual(["BOUNDARY-011"]);
    expect(codes([{ ...dependency, specifier: "fastify-plugin" }])).toEqual(["BOUNDARY-036"]);
    expect(codes([{ ...dependency, path: file("orders/presentation/route") }])).toEqual([]);
    const barrel = file("orders/shared/http");
    expect(codes([{ ...dependency, specifier: "./barrel.js", sourceTarget: barrel }], true,
      { effects: [{ path: dependency.path, dependencyPackage: "fastify" }] })).toContain("BOUNDARY-036");
    expect(codes([{ ...dependency, specifier: "./barrel.js", sourceTarget: barrel },
      { ...dependency, path: barrel, specifier: "fastify", form: "re-export" }])).not.toContain("BOUNDARY-036");
    expect(codes([{ ...dependency, specifier: "unclassified-wrapper" }])).toEqual([]);
  });
  it("evaluates IO, environment and presentation dependencies independently", () => {
    const effects = [
      { path: file("orders/domain/order"), directIo: true, api: "fs.readFileSync" },
      { path: file("orders/domain/config"), processEnvironment: true, api: "process.env" },
      { path: file("orders/application/config"), processEnvironment: true, api: "process.env" },
    ];
    expect(codes([], true, { effects })).toEqual(["BOUNDARY-037", "BOUNDARY-049", "BOUNDARY-050"]);
    expect(codes([{ path: file("orders/presentation/route"), specifier: "pg", status: "resolved" }])).toContain("BOUNDARY-047");
  });
  it("keeps classified colocated tests outside production core effect requirements", () => {
    const path = file("orders/domain/order.test");
    expect(codes([], true, { effects: [{ path, directIo: true, api: "readFile" },
      { path, processEnvironment: true }, { path, dependencyPackage: "fastify" }], testPaths: [path] })).toEqual([]);
  });
  it("reports a module runtime cycle with the full qualified chain, and ignores erased type cycles", () => {
    const cycle = [edge("orders/infrastructure/adapters/a", "billing/index", { importedNames: ["chargeOrder"], kind: "value", runtime: "value" }),
      edge("billing/infrastructure/adapters/b", "orders/index", { importedNames: ["placeOrder"], kind: "value", runtime: "value" })];
    expect(evaluate(cycle).findings).toContainEqual(expect.objectContaining({ ruleId: "DEPS-005", chain: ["api:orders", "api:billing", "api:orders"] }));
    expect(codes(cycle.map((entry) => ({ ...entry, kind: "type", runtime: "erased" })))).not.toContain("DEPS-005");
  });
  it("excludes observed test imports from runtime module cycles without requiring an edge flag", () => {
    const production = edge("orders/infrastructure/adapters/a", "billing/index", { importedNames: ["chargeOrder"], kind: "value", runtime: "value" });
    const test = edge("billing/tests/a.test", "orders/index", { importedNames: ["placeOrder"], kind: "value", runtime: "value" });
    expect(codes([production, test], true, { testPaths: [test.path], testOwners: { [test.path]: "billing" } })).not.toContain("DEPS-005");
  });
  it("preserves unknown adapter declarations and reports missing and foreign ports separately", () => {
    const path = file("orders/infrastructure/adapters/db");
    const portsAndAdapters = { adapterPoints: [{ file: path, location: { line: 3, column: 1 }, status: "missing", reason: "No own port" }], unknown: [{ file: path, reason: "wrapper" }] };
    expect(codes([], true, { portsAndAdapters })).toEqual(["API-006"]);
    expect(evaluate([], true, { portsAndAdapters }).unknown).toHaveLength(1);
  });
  it("validates complete declarations, renamed roles and disjoint paths without mutating input", () => {
    const { config } = fixture();
    const before = structuredClone(config);
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    expect(config).toEqual(before);
    config.applications.api.architecture.layers.presentation = "http";
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    config.applications.api.architecture.layers.domain = "http/nested";
    expect(validateRepositoryModelConfig(config)).toEqual(expect.arrayContaining([expect.objectContaining({ code: "invalid-server-architecture" })]));
    Object.assign(config.applications.api, { architecture: null });
    expect(validateRepositoryModelConfig(config)).toEqual(expect.arrayContaining([expect.objectContaining({ field: "applications.api.architecture.profile" })]));
  });
  it("requires one root business entry and rejects applicationExports", () => {
    const { config } = fixture();
    const architecture = config.applications.api.architecture;
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    architecture.entries.public = "application/index.ts";
    expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({ field: "applications.api.architecture.entries.public" }));
    architecture.entries.public = "register-http.ts";
    expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({ field: "applications.api.architecture.entries.public" }));
    Object.assign(architecture, { entries: { assembly: "index.ts", application: "application/index.ts" } });
    expect(validateRepositoryModelConfig(config)).not.toEqual([]);
    architecture.entries = { public: "index.ts" };
    Object.assign(architecture.modules.billing, { applicationExports: [] });
    expect(validateRepositoryModelConfig(config)).not.toEqual([]);
  });
});
