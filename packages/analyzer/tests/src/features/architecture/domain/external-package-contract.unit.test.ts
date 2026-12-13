import { describe, expect, it } from "vitest";

import { checkWorkspaceGraph } from "#src/features/analysis/infrastructure/checks/workspace-graph.js";
import { evaluatePackageContractGraph } from "#src/features/architecture/domain/package-contract-graph.js";
import { getRepositoryModelReference, resolveRepositoryModel, validateRepositoryModelConfig } from "@monoatlas/analyzer/architecture";
import { collectRuleDefinitions, lintMessageRegistry } from "@monoatlas/analyzer/registry";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

type Entry = { version?: string; workspaceId?: string; entries: Record<string, { capabilities?: string[]; kind?: string }> };
const declaration = (capabilities: ("browser" | "node" | "tooling")[] = ["browser", "node"], kind: "runtime" | "types" | "tooling" | "test-support" | "asset" = "runtime") => ({ version: "1.2.3", entries: {
  ".": { capabilities, kind },
} });
const configFor = () => ({ ...repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [] }),
  externalPackages: { "@vendor/library": declaration() } });

function graphFor(contract = declaration(), edgeChanges = {}) {
  const owner = { kind: "application", applicationId: "client", workspaceId: "client" };
  const source = "apps/client/src/main.ts";
  return { apiVersion: "monoatlas.workspace-graph/v1",
    nodes: [{ id: "client", root: "apps/client", manifestPath: "apps/client/package.json", managed: true, owner,
      manifest: { name: "@shop/client", dependencies: { "@vendor/library": "1.2.3" } } }],
    edges: [{ path: source, fromWorkspaceId: "client", fromOwner: owner, host: "browser", runtime: "value", kind: "value",
      specifier: "@vendor/library", packageName: "@vendor/library", installedVersion: "1.2.3", status: "resolved",
      target: "/installed/node_modules/@vendor/library/index.js", conditions: ["browser", "import", "default"], ...edgeChanges }],
    manifests: [], unknown: [],
    packageContractFacts: { entries: [], browserRoots: [{ path: source, workspaceId: "client", owner }],
      productionRoots: [{ path: source, workspaceId: "client", owner, host: "browser" }] },
    ...(contract === undefined ? {} : { externalPackages: { "@vendor/library": contract } }),
  };
}

describe("explicit external package capability contracts", () => {
  it("exposes the version and exact-entry configuration inputs through public rule inspection", () => {
    const definitions = collectRuleDefinitions(lintMessageRegistry);
    for (const code of ["BOUNDARY-010", "BOUNDARY-045", "BOUNDARY-046"]) {
      const { definition } = definitions.find((entry) => entry.definition.code === code)!;
      expect(definition.configuration.inputs.map((input: {path: string}) => input.path)).toEqual(expect.arrayContaining([
        "externalPackages.<name>.version", "externalPackages.<name>.entries.<subpath>",
      ]));
    }
  });
  it("retains complete declarations in inspection without assigning workspace ownership or running checks", () => {
    const config = configFor();
    const before = structuredClone(config);
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    expect(resolveRepositoryModel(config).externalPackages).toEqual(config.externalPackages);
    const reference = getRepositoryModelReference(config);
    expect(reference.externalPackages).toEqual(config.externalPackages);
    expect(reference.packages).toEqual([]);
    expect(reference.analysis.status).toBe("not-run");
    expect(config).toEqual(before);
    Reflect.deleteProperty(config, "externalPackages");
    expect(resolveRepositoryModel(config)).not.toHaveProperty("externalPackages");
  });

  it.each([
    ["missing version", (entry: Entry) => { delete entry.version; }],
    ["version range", (entry: Entry) => { entry.version = "^1.2.3"; }],
    ["missing capabilities", (entry: Entry) => { delete entry.entries["."].capabilities; }],
    ["missing kind", (entry: Entry) => { delete entry.entries["."].kind; }],
    ["unknown declaration", (entry: Entry) => { entry.workspaceId = "client"; }],
    ["empty entries", (entry: Entry) => { entry.entries = {}; }],
    ["wildcard subpath", (entry: Entry) => { entry.entries["./*"] = entry.entries["."]; }],
  ])("rejects an incomplete or ambiguous contract: %s", (_label, mutate) => {
    const config = configFor();
    mutate(config.externalPackages["@vendor/library"]);
    expect(validateRepositoryModelConfig(config).length).toBeGreaterThan(0);
  });

  it.each(["./../private", "./a//b", "./a/./b"])("rejects malformed exact subpath %s", (key) => {
    const config = configFor();
    (config.externalPackages["@vendor/library"] as Entry).entries[key] = { capabilities: ["node"], kind: "runtime" };
    expect(validateRepositoryModelConfig(config)).toEqual(expect.arrayContaining([expect.objectContaining({ code: "invalid-subpath" })]));
  });

  it("requires runtime/tooling capabilities and rejects a duplicate managed package name", () => {
    const config = configFor();
    config.externalPackages["@vendor/library"] = declaration(["tooling"]);
    expect(validateRepositoryModelConfig(config)).toEqual(expect.arrayContaining([expect.objectContaining({ code: "runtime-host-required" })]));
    config.externalPackages["@vendor/library"] = declaration(["node"], "tooling");
    expect(validateRepositoryModelConfig(config)).toEqual(expect.arrayContaining([expect.objectContaining({ code: "tooling-capability-required" })]));
    const managed = repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [
      { id: "library", workspaceId: "library", root: "packages/library", name: "@vendor/library", capabilities: ["browser", "node"] },
    ] });
    managed.externalPackages = { "@vendor/library": declaration() };
    expect(validateRepositoryModelConfig(managed)).toEqual(expect.arrayContaining([expect.objectContaining({ code: "managed-package-conflict" })]));
  });

  it("uses version-matched declared entries without inventing external source inspection", () => {
    const graph = graphFor();
    const before = structuredClone(graph);
    expect(evaluatePackageContractGraph(graph)).toEqual({ findings: [], unknown: [] });
    expect(graph).toEqual(before);
  });

  it.each([
    ["no declaration", () => { const graph = graphFor(); delete graph.externalPackages; return graph; }, /not declared/],
    ["different installed version", () => graphFor(declaration(), { installedVersion: "1.2.4" }), /resolved installed version is 1.2.4/],
    ["no installed version evidence", () => graphFor(declaration(), { installedVersion: undefined }), /installed version is unknown/],
    ["undeclared subpath", () => graphFor(declaration(), { specifier: "@vendor/library/browser" }), /exact public entry/],
    ["runtime use of types-only entry", () => graphFor(declaration(["browser", "node"], "types")), /types-only/],
  ])("retains unknown for %s", (_label, make, reason) => {
    const result = evaluatePackageContractGraph(make());
    expect(result.findings).toEqual([]);
    expect(result.unknown.length).toBeGreaterThan(0);
    expect(result.unknown.every((item) => reason.test(item.reason))).toBe(true);
  });

  it.each<[NonNullable<Parameters<typeof declaration>[0]>, NonNullable<Parameters<typeof declaration>[1]>, string]>([
    [["node"], "runtime", "BOUNDARY-045"],
    [["tooling"], "tooling", "BOUNDARY-046"],
    [["browser", "node"], "test-support", "BOUNDARY-010"],
  ])("enforces the existing requirement for %s %s entries", (hosts, kind, rule) => {
    const result = evaluatePackageContractGraph(graphFor(declaration(hosts, kind)));
    expect(result.unknown).toEqual([]);
    const finding = result.findings.find((item) => item.ruleId === rule);
    expect(finding).toBeDefined();
    expect(finding!.chain![0].externalContract).toMatchObject({ kind: "consumer-declaration", version: "1.2.3" });
  });

  it("retains rule severity, disabled controls, exceptions and independent requirements", () => {
    let graph = graphFor(declaration(["node"], "runtime"));
    const control = { enabled: true, severity: "warning", exceptions: [], options: {} };
    expect(checkWorkspaceGraph({ graph, rules: { "BOUNDARY-045": control } })).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "BOUNDARY-045", severity: "warning" }),
    ]));
    graph = graphFor(declaration(["node"], "runtime"));
    expect(checkWorkspaceGraph({ graph, rules: { "BOUNDARY-045": { ...control, enabled: false } } })).toEqual([]);
    graph = graphFor(declaration(["node"], "runtime"));
    expect(checkWorkspaceGraph({ graph, rules: { "BOUNDARY-045": { ...control, exceptions: ["apps/client/src/main.ts"] } } })).toEqual([]);
    graph = graphFor(declaration(["node", "tooling"], "tooling"));
    expect(checkWorkspaceGraph({ graph, rules: { "BOUNDARY-045": { ...control, enabled: false } } }).map((item) => item.ruleId)).toContain("BOUNDARY-046");
  });

  it("keeps BOUNDARY-045 scoped to browser graphs and BOUNDARY-046 to production tooling", () => {
    const graph = graphFor(declaration(["browser"], "runtime"), { host: "node" });
    graph.packageContractFacts.browserRoots = [];
    graph.packageContractFacts.productionRoots[0].host = "node";
    expect(evaluatePackageContractGraph(graph)).toEqual({ findings: [], unknown: [] });
  });

  it("cannot override unresolved resolver evidence or Node builtins with declarations", () => {
    let result = evaluatePackageContractGraph(graphFor(declaration(), { status: "unknown", reason: "Unsupported active condition." }));
    expect(result.unknown.every((item) => item.reason === "Unsupported active condition.")).toBe(true);
    expect(result.unknown.length).toBeGreaterThan(0);
    result = evaluatePackageContractGraph(graphFor(declaration(), { status: "builtin", target: "node:fs", specifier: "node:fs" }));
    expect(result.findings.some((item) => item.ruleId === "BOUNDARY-045")).toBe(true);
  });

  it("terminates value reachability at recognized assets while retaining missing-asset unknowns", () => {
    expect(evaluatePackageContractGraph(graphFor(declaration(), { asset: true, assetQuery: "url" }))).toEqual({ findings: [], unknown: [] });
    const result = evaluatePackageContractGraph(graphFor(declaration(), { asset: true, status: "unresolved", reason: "Asset file is absent." }));
    expect(result.unknown.every((item) => item.reason === "Asset file is absent.")).toBe(true);
    expect(result.unknown.length).toBeGreaterThan(0);
  });
});
