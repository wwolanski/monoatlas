import { describe, expect, it } from "vitest";

import { evaluateServerArchitecture, serverRuleApplications } from "#src/domain/architecture/server-boundary-contract.js";
import { createServerArchitecture, resolveRepositoryModel, validateRepositoryModelConfig } from "@repoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

function fixture(ports = true, units = ["orders", "billing"]) {
  const config = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units }], packages: [], unmanaged: [] });
  config.applications.api.architecture = createServerArchitecture({ units, portsAndAdapters: ports,
    modules: { orders: { applicationExports: ["placeOrder"] }, billing: { applicationExports: ["chargeOrder", "Invoice"] } } });
  return { config, app: resolveRepositoryModel(config).applications[0] };
}
const root = "services/api/src/modules";
const file = (value) => `${root}/${value}.ts`;
const edge = (source, target, extra = {}) => ({ path: file(source), sourceTarget: file(target), status: "resolved", kind: "type", runtime: "erased", specifier: "./target.js", line: 1, column: 1, ...extra });
const evaluate = (edges, ports = true, options = {}) => evaluateServerArchitecture({ application: fixture(ports).app, graph: { edges }, ...options });
const codes = (edges, ports = true, options) => evaluate(edges, ports, options).findings.map(({ ruleId }) => ruleId);

describe("server role boundary contract", () => {
  it("does not require artificial port or adapter declarations for pure modules", () => {
    expect(evaluate([])).toEqual({ findings: [], unknown: [] });
    expect(codes([edge("orders/application/run", "orders/domain/order")])).toEqual([]);
  });
  it("evaluates root-owned module boundaries without claiming nested workspace edges", () => {
    const architecture = createServerArchitecture({ units: ["orders", "billing"] });
    const application = { id: "api", workspaceId: "api", root: ".", profile: { id: "node-server" },
      paths: { source: "src", tests: "tests", units: "src/modules" }, architecture, roles: architecture.layers,
      units: ["orders", "billing"].map((id) => ({ id, path: `src/modules/${id}`,
        owner: { kind: "business-unit", applicationId: "api", unitId: id, workspaceId: "api" } })),
      owner: { kind: "application", applicationId: "api", workspaceId: "api" } };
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
  it("activates module cycle checking only when distinct modules can form a cycle", () => {
    for (const units of [[], ["orders"]]) {
      expect(serverRuleApplications(fixture(true, units).app).some(({ ruleId }) => ruleId === "DEPS-005")).toBe(false);
    }
    expect(serverRuleApplications(fixture(true, ["orders", "billing"]).app).some(({ ruleId }) => ruleId === "DEPS-005")).toBe(true);
  });
  it("distinguishes public visibility, public export access, and adapter privacy", () => {
    const adapter = "orders/infrastructure/adapters/provider";
    const provider = "billing/index";
    expect(codes([edge(adapter, provider, { importedNames: ["chargeOrder", "Invoice"] })])).toEqual([]);
    expect(codes([edge(adapter, provider, { importedNames: ["chargeOrder"] })], false)).toEqual(["BOUNDARY-051"]);
    expect(codes([edge(adapter, provider, { importedNames: ["chargeOrder", "registerBilling"] })])).toEqual(["BOUNDARY-051"]);
    expect(codes([edge(adapter, provider, { importedNames: ["default"] })])).toEqual(["BOUNDARY-051"]);
    expect(codes([edge(adapter, provider, { importedNames: null })])).toEqual(["BOUNDARY-051"]);
    expect(codes([edge(adapter, "billing/application/index", { importedNames: ["chargeOrder"] })])).toEqual(["BOUNDARY-007"]);
    expect(codes([edge("orders/application/run", provider, { importedNames: ["chargeOrder"] })])).toEqual(["BOUNDARY-051"]);
    expect(codes([edge("orders/composition/create", "orders/index", { importedNames: ["placeOrder"] })])).toEqual(["BOUNDARY-016"]);
    expect(codes([edge(adapter, provider, { path: "services/api/src/app/assembly/build-app.ts", importedNames: ["default", "chargeOrder"] })])).toEqual([]);
    expect(codes([edge("orders/infrastructure/adapters/provider", "billing/infrastructure/adapters/db")])).toEqual(expect.arrayContaining(["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-042"]));
    expect(codes([edge("orders/composition/create", "orders/infrastructure/adapters/db")])).toEqual([]);
  });
  it("leaves unobserved public export names unknown for an eligible adapter", () => {
    const dependency = edge("orders/infrastructure/adapters/provider", "billing/index");
    const result = evaluate([dependency]);
    expect(result.findings).toEqual([]);
    expect(result.unknown).toEqual([{ ...dependency, ruleId: "BOUNDARY-051", reason: "server-public-export-access-unobserved" }]);
  });
  it("checks side-effect access when a clause of inline type imports is preserved at runtime", () => {
    const dependency = edge("orders/infrastructure/adapters/provider", "billing/index", { importedNames: ["Invoice"], inlineTypes: true });
    expect(codes([dependency])).toEqual([]);
    expect(codes([{ ...dependency, runtime: "value" }])).toEqual(["BOUNDARY-051"]);
    expect(evaluate([{ ...dependency, runtime: "unknown" }]).unknown).toEqual([
      expect.objectContaining({ ruleId: "BOUNDARY-051" }),
    ]);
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
    config.applications.api.architecture = null;
    expect(validateRepositoryModelConfig(config)).toEqual(expect.arrayContaining([expect.objectContaining({ field: "applications.api.architecture.profile" })]));
  });
  it("requires one root entry and explicit unique application export names", () => {
    const { config } = fixture();
    const architecture = config.applications.api.architecture;
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    architecture.entries.public = "application/index.ts";
    expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({ field: "applications.api.architecture.entries.public" }));
    architecture.entries = { assembly: "index.ts", application: "application/index.ts" };
    expect(validateRepositoryModelConfig(config)).not.toEqual([]);
    architecture.entries = { public: "index.ts" };
    for (const invalid of [undefined, ["default"], ["chargeOrder", "chargeOrder"]]) {
      architecture.modules.billing.applicationExports = invalid;
      expect(validateRepositoryModelConfig(config)).not.toEqual([]);
    }
  });
});
