import { describe, expect, it } from "vitest";
import { createServerArchitecture, resolveRepositoryModel, validateRepositoryModelConfig } from "@repoatlas/analyzer/architecture";
import { evaluateServerArchitecture, serverRuleApplications } from "@/domain/architecture/server-boundary-contract.js";
import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

function fixture(ports = true) {
  const config = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders", "billing"] }], packages: [], unmanaged: [] });
  config.applications.api.architecture = createServerArchitecture({ units: ["orders", "billing"], portsAndAdapters: ports });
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
  it("distinguishes public visibility, consumer entry role, and adapter privacy", () => {
    expect(codes([edge("orders/infrastructure/adapters/provider", "billing/application/index")])).toEqual([]);
    expect(codes([edge("orders/infrastructure/adapters/provider", "billing/index")])).toContain("BOUNDARY-051");
    expect(codes([edge("orders/application/run", "billing/application/index")])).toContain("BOUNDARY-051");
    expect(codes([edge("orders/infrastructure/adapters/provider", "billing/infrastructure/adapters/db")])).toEqual(expect.arrayContaining(["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-042"]));
    expect(codes([edge("orders/composition/create", "orders/infrastructure/adapters/db")])).toEqual([]);
  });
  it("allows only own classified tests to access concrete adapters", () => {
    expect(codes([edge("orders/a.test", "orders/infrastructure/adapters/db", { testOnly: true })])).toEqual([]);
    expect(codes([edge("billing/a.test", "orders/infrastructure/adapters/db", { testOnly: true })])).toEqual(expect.arrayContaining(["TEST-001", "BOUNDARY-042"]));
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
    const cycle = [edge("orders/infrastructure/adapters/a", "billing/application/index", { kind: "value", runtime: "value" }),
      edge("billing/infrastructure/adapters/b", "orders/application/index", { kind: "value", runtime: "value" })];
    expect(evaluate(cycle).findings).toContainEqual(expect.objectContaining({ ruleId: "DEPS-005", chain: ["api:orders", "api:billing", "api:orders"] }));
    expect(codes(cycle.map((entry) => ({ ...entry, kind: "type", runtime: "erased" })))).not.toContain("DEPS-005");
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
});
