import { describe, expect, it } from "vitest";

import { evaluateWorkspaceGraph } from "#src/features/architecture/domain/workspace-graph.js";

const nodes = [
  { id: "$root", root: ".", manifestPath: "package.json", manifest: { name: "repo", dependencies: {} }, owner: { kind: "repository" }, managed: true },
  { id: "client", root: "apps/client", manifestPath: "apps/client/package.json", manifest: { name: "@shop/client", dependencies: { "@shop/contracts": "workspace:*", "@shop/shared": "workspace:*", "@shop/server": "workspace:*" }, devDependencies: {} }, owner: { kind: "application", applicationId: "client", workspaceId: "client" }, managed: true },
  { id: "server", root: "apps/server", manifestPath: "apps/server/package.json", manifest: { name: "@shop/server", dependencies: {} }, owner: { kind: "application", applicationId: "server", workspaceId: "server" }, managed: true },
  { id: "contracts", root: "packages/contracts", manifestPath: "packages/contracts/package.json", manifest: { name: "@shop/contracts", dependencies: { "@shop/shared": "workspace:*" } }, packagePolicy: { allowedDependencies: [] }, owner: { kind: "package", packageId: "contracts", workspaceId: "contracts" }, managed: true },
  { id: "shared", root: "packages/shared", manifestPath: "packages/shared/package.json", manifest: { name: "@shop/shared", dependencies: { "@shop/contracts": "workspace:*" } }, packagePolicy: { allowedDependencies: null }, owner: { kind: "package", packageId: "shared", workspaceId: "shared" }, managed: true },
  { id: "unmanaged", root: "tools/legacy", manifestPath: "tools/legacy/package.json", manifest: { name: "legacy", dependencies: {} }, owner: null, managed: false },
];

const edge = (overrides = {}) => ({
  path: "apps/client/src/use.ts",
  line: 4,
  column: 1,
  specifier: "@shop/contracts",
  kind: "value",
  form: "import",
  fromWorkspaceId: "client",
  toWorkspaceId: "contracts",
  fromOwner: nodes[1].owner,
  toOwner: nodes[3].owner,
  packageName: "@shop/contracts",
  status: "resolved",
  public: true,
  target: "packages/contracts/src/index.ts",
  conditions: [],
  testOnly: false,
  ...overrides,
});

function ids(graphEdges: readonly object[], graphNodes: readonly object[] = nodes) {
  return evaluateWorkspaceGraph({ nodes: graphNodes, edges: graphEdges }).map(({ ruleId }) => ruleId);
}

describe("workspace graph rule evaluation", () => {
  it("reports an absent declaration and distinguishes a production import placed only in devDependencies", () => {
    const result = evaluateWorkspaceGraph({
      nodes: nodes.map((node) => node.id === "client" ? { ...node, manifest: { ...node.manifest, dependencies: {}, devDependencies: { "@shop/contracts": "workspace:*" } } } : node),
      edges: [edge()],
    });
    expect(result.map(({ ruleId }) => ruleId)).toEqual(["DEPS-015"]);
    expect(result[0]).toMatchObject({ path: "apps/client/src/use.ts", line: 4, column: 1 });
  });

  it("checks manifest ownership for recognized blocked and missing-artifact imports", () => {
    const undeclared = nodes.map((node) => node.id === "client"
      ? { ...node, manifest: { name: "@shop/client", dependencies: {} } }
      : node);
    expect(ids([edge({ status: "blocked" })], undeclared)).toEqual(["DEPS-003"]);
    expect(ids([edge({ status: "missing-artifact" })], undeclared)).toEqual(["DEPS-003"]);
    const devOnly = nodes.map((node) => node.id === "client"
      ? { ...node, manifest: { name: "@shop/client", dependencies: {}, devDependencies: { "@shop/contracts": "workspace:*" } } }
      : node);
    expect(ids([edge({ status: "blocked" })], devOnly)).toEqual(["DEPS-015"]);
    expect(ids([edge({ status: "missing-artifact" })], devOnly)).toEqual(["DEPS-015"]);
  });

  it("accepts any declared dependency section for DEPS-003 and role-appropriate production sections for DEPS-015", () => {
    const importer = (section: string, testOnly = false, kind = "value") => {
      const graphNodes = nodes.map((node) => node.id === "client"
        ? { ...node, manifest: { ...node.manifest, dependencies: section === "devDependencies" ? {} : { "@shop/contracts": "workspace:*" }, [section]: { "@shop/contracts": "workspace:*" } } }
        : node);
      return ids([edge({ testOnly, kind })], graphNodes);
    };
    expect(importer("dependencies")).toEqual([]);
    expect(importer("peerDependencies")).toEqual([]);
    expect(importer("optionalDependencies")).toEqual([]);
    expect(importer("devDependencies", true)).toEqual([]);
    expect(importer("devDependencies", false, "type")).toEqual([]);
    expect(importer("devDependencies")).toEqual(["DEPS-015"]);
  });

  it("ignores unmanaged importers and same-workspace self references", () => {
    expect(ids([edge({ fromWorkspaceId: "unmanaged", fromOwner: null })])).toEqual([]);
    expect(ids([edge({ fromWorkspaceId: "client", toWorkspaceId: "client" })])).toEqual([]);
  });

  it("reports private package imports only when export visibility is known to be private", () => {
    expect(ids([edge({ public: false })])).toEqual(["BOUNDARY-017"]);
    expect(ids([edge({ public: false, packageName: null, specifier: "../../packages/contracts/src/private.ts" })])).toEqual(["BOUNDARY-017"]);
    expect(ids([edge({ public: true })])).toEqual([]);
    expect(ids([edge({ public: null })])).toEqual([]);
    expect(ids([edge({ status: "unknown", public: false })])).toEqual([]);
  });

  it("reports recognized blocked private entries unless the target package policy opts out", () => {
    expect(ids([edge({ status: "blocked", public: false })])).toEqual(["BOUNDARY-017"]);
    const noPublicImportPolicy = nodes.map((node) => node.id === "contracts"
      ? { ...node, packagePolicy: { enabled: true, enforcePublicImports: false } }
      : node);
    expect(ids([edge({ status: "blocked", public: false })], noPublicImportPolicy)).toEqual([]);
    const disabled = nodes.map((node) => node.id === "contracts"
      ? { ...node, packagePolicy: { enabled: false, enforcePublicImports: true } }
      : node);
    expect(ids([edge({ public: false })], disabled)).toEqual([]);
  });

  it("uses explicit package allowlists and treats absent allowlists as unrestricted", () => {
    expect(ids([edge({ fromWorkspaceId: "contracts", fromOwner: nodes[3].owner, toWorkspaceId: "shared", toOwner: nodes[4].owner, packageName: "@shop/shared" })])).toEqual(["BOUNDARY-018"]);
    expect(ids([edge({ fromWorkspaceId: "contracts", fromOwner: nodes[3].owner, toWorkspaceId: "shared", toOwner: nodes[4].owner, packageName: null, specifier: "../shared/src/index.ts" })])).toEqual(["BOUNDARY-018"]);
    expect(ids([edge({ fromWorkspaceId: "shared", fromOwner: nodes[4].owner, toWorkspaceId: "contracts", toOwner: nodes[3].owner, packageName: "@shop/contracts" })])).toEqual([]);
    expect(ids([edge({ fromWorkspaceId: "contracts", fromOwner: nodes[3].owner, toWorkspaceId: "shared", toOwner: nodes[4].owner, packageName: "@shop/shared", status: "unknown" })])).toEqual([]);
    const disabled = nodes.map((node) => node.id === "contracts"
      ? { ...node, packagePolicy: { enabled: false, allowedDependencies: [] } }
      : node);
    expect(ids([edge({ fromWorkspaceId: "contracts", fromOwner: nodes[3].owner, toWorkspaceId: "shared", toOwner: nodes[4].owner, packageName: "@shop/shared" })], disabled)).toEqual([]);
  });

  it("reports app-to-other-app and package-to-app edges across value, type, and re-export forms", () => {
    const crossApp = edge({ fromWorkspaceId: "client", toWorkspaceId: "server", fromOwner: nodes[1].owner, toOwner: nodes[2].owner, packageName: null });
    expect(ids([crossApp])).toEqual(["BOUNDARY-043"]);
    expect(ids([crossApp, edge({ ...crossApp, kind: "type", form: "re-export" })])).toEqual(["BOUNDARY-043", "BOUNDARY-043"]);
    expect(ids([edge({ fromWorkspaceId: "contracts", fromOwner: nodes[3].owner, toWorkspaceId: "server", toOwner: nodes[2].owner, kind: "type", form: "re-export", packageName: null })])).toEqual(["BOUNDARY-044"]);
    expect(ids([edge({ fromWorkspaceId: "client", toWorkspaceId: "server", fromOwner: nodes[1].owner, toOwner: nodes[2].owner, status: "unknown", packageName: null })])).toEqual([]);
  });

  it("keeps business units in the same application and unresolved edges out of owner-boundary findings", () => {
    const unit = { ...nodes[1], id: "client-unit", owner: { kind: "business-unit", applicationId: "client", unitId: "orders", workspaceId: "client" } };
    const sameApplication = edge({ fromWorkspaceId: "client", toWorkspaceId: "client-unit", toOwner: unit.owner, packageName: null });
    const unresolvedOtherApp = edge({ fromWorkspaceId: "client", toWorkspaceId: "server", toOwner: nodes[2].owner, status: "unresolved", packageName: null });
    expect(ids([sameApplication], [...nodes, unit])).toEqual([]);
    expect(ids([unresolvedOtherApp])).toEqual([]);
  });

  it("uses source-mapped missing artifacts for owner boundaries but ignores unknown ownership", () => {
    const crossApp = edge({ fromWorkspaceId: "client", toWorkspaceId: "server", fromOwner: nodes[1].owner, toOwner: nodes[2].owner, packageName: null });
    expect(ids([{ ...crossApp, status: "missing-artifact", sourceTarget: "apps/server/src/missing.ts" }])).toEqual(["BOUNDARY-043"]);
    expect(ids([{ ...crossApp, status: "missing-artifact" }])).toEqual([]);
    expect(ids([{ ...crossApp, status: "unknown", sourceTarget: "apps/server/src/missing.ts" }])).toEqual([]);
    const packageToApp = edge({ fromWorkspaceId: "contracts", fromOwner: nodes[3].owner, toWorkspaceId: "server", toOwner: nodes[2].owner, packageName: null });
    expect(ids([{ ...packageToApp, status: "missing-artifact", sourceTarget: "apps/server/src/missing.ts" }])).toEqual(["BOUNDARY-044"]);
  });

  it("reports complete runtime cycle chains while ignoring type-only, unresolved, and unmanaged cycles", () => {
    const runtimeA = edge({ fromWorkspaceId: "client", toWorkspaceId: "server", fromOwner: nodes[1].owner, toOwner: nodes[2].owner, packageName: null, path: "apps/client/src/a.ts" });
    const runtimeB = edge({ fromWorkspaceId: "server", toWorkspaceId: "client", fromOwner: nodes[2].owner, toOwner: nodes[1].owner, packageName: null, path: "apps/server/src/b.ts" });
    const cycle = evaluateWorkspaceGraph({ nodes, edges: [runtimeA, runtimeB] });
    expect(cycle.filter(({ ruleId }) => ruleId === "DEPS-005")).toHaveLength(1);
    expect(cycle.find(({ ruleId }) => ruleId === "DEPS-005")).toMatchObject({ ruleId: "DEPS-005", chain: ["client", "server", "client"], path: "apps/server/src/b.ts" });
    expect(ids([runtimeA, { ...runtimeB, kind: "type" }])).toEqual(["BOUNDARY-043", "BOUNDARY-043"]);
    expect(ids([runtimeA, { ...runtimeB, status: "unresolved" }])).toEqual(["BOUNDARY-043"]);
    expect(ids([runtimeA, { ...runtimeB, fromWorkspaceId: "unmanaged", fromOwner: null }])).toEqual(["BOUNDARY-043"]);
  });

  it("reports resolved executing source cycles within managed workspaces per host", () => {
    const sourceA = edge({ path: "packages/contracts/src/a.js", sourceTarget: "packages/contracts/src/b.js",
      fromWorkspaceId: "contracts", toWorkspaceId: "contracts", host: "node", runtime: "value", line: 2 });
    const sourceB = edge({ path: "packages/contracts/src/b.js", sourceTarget: "packages/contracts/src/a.js",
      fromWorkspaceId: "contracts", toWorkspaceId: "contracts", host: "node", runtime: "value", line: 3 });
    const findings = evaluateWorkspaceGraph({ nodes, edges: [sourceA, sourceB] }).filter(({ ruleId }) => ruleId === "DEPS-005");
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      path: "packages/contracts/src/b.js",
      line: 3,
      chain: ["packages/contracts/src/a.js", "packages/contracts/src/b.js", "packages/contracts/src/a.js"],
      steps: [
        { path: "packages/contracts/src/a.js", target: "packages/contracts/src/b.js", host: "node" },
        { path: "packages/contracts/src/b.js", target: "packages/contracts/src/a.js", host: "node" },
      ],
    });

    const browserEdges = [sourceA, sourceB].map((item) => ({ ...item, host: "browser" }));
    expect(evaluateWorkspaceGraph({ nodes, edges: [sourceA, sourceB, ...browserEdges] })
      .filter(({ ruleId }) => ruleId === "DEPS-005")).toHaveLength(2);
    expect(evaluateWorkspaceGraph({ nodes, edges: [sourceA, browserEdges[1]] })
      .filter(({ ruleId }) => ruleId === "DEPS-005")).toEqual([]);
    // An inline type modifier may still emit a runtime module load.
    const self = { ...sourceA, sourceTarget: sourceA.path, kind: "type", runtime: "value" };
    expect(evaluateWorkspaceGraph({ nodes, edges: [self] })).toContainEqual(
      expect.objectContaining({ ruleId: "DEPS-005", chain: [self.path, self.path] }),
    );
  });

  it("excludes nonexecuting, unresolved, test, tooling, asset, and cross-workspace source edges from file cycles", () => {
    const sourceA = edge({ path: "packages/contracts/src/a.js", sourceTarget: "packages/contracts/src/b.js",
      fromWorkspaceId: "contracts", toWorkspaceId: "contracts", host: "node", runtime: "value" });
    const sourceB = edge({ path: "packages/contracts/src/b.js", sourceTarget: "packages/contracts/src/a.js",
      fromWorkspaceId: "contracts", toWorkspaceId: "contracts", host: "node", runtime: "value" });
    const excluded = [
      { ...sourceA, runtime: "erased" },
      { ...sourceA, kind: "type", runtime: "unknown" },
      { ...sourceA, status: "unknown" },
      { ...sourceA, testOnly: true },
      { ...sourceA, toolingConfig: true },
      { ...sourceA, asset: true },
      { ...sourceA, sourceTarget: "packages/contracts/src/image.svg" },
      { ...sourceA, toWorkspaceId: "shared" },
      { ...sourceA, fromWorkspaceId: "unmanaged", toWorkspaceId: "unmanaged" },
    ];
    for (const firstEdge of excluded) {
      expect(evaluateWorkspaceGraph({ nodes, edges: [firstEdge, sourceB] }).filter(({ ruleId }) => ruleId === "DEPS-005")).toEqual([]);
    }
  });

  it("walks large source-cycle graphs without recursive traversal", () => {
    const count = 5000;
    const sourceEdges = Array.from({ length: count }, (_, index) => {
      const current = `packages/contracts/src/module-${String(index).padStart(4, "0")}.js`;
      const next = `packages/contracts/src/module-${String((index + 1) % count).padStart(4, "0")}.js`;
      return edge({ path: current, sourceTarget: next, fromWorkspaceId: "contracts", toWorkspaceId: "contracts",
        host: "node", runtime: "value" });
    });
    const findings = evaluateWorkspaceGraph({ nodes, edges: sourceEdges }).filter(({ ruleId }) => ruleId === "DEPS-005");
    expect(findings).toHaveLength(1);
    expect(findings[0].chain).toHaveLength(count + 1);
  });

  it("walks deep acyclic source graphs and starts a separate cycle from another root", () => {
    const count = 5000;
    const acyclic = Array.from({ length: count }, (_, index) => edge({
      path: `packages/contracts/src/module-${index}.js`,
      sourceTarget: `packages/contracts/src/module-${index + 1}.js`,
      fromWorkspaceId: "contracts",
      toWorkspaceId: "contracts",
      host: "node",
      runtime: "value",
    }));
    const secondRoot = [
      edge({ path: "apps/server/src/a.js", sourceTarget: "apps/server/src/b.js", fromWorkspaceId: "server", toWorkspaceId: "server",
        host: "node", runtime: "value" }),
      edge({ path: "apps/server/src/b.js", sourceTarget: "apps/server/src/a.js", fromWorkspaceId: "server", toWorkspaceId: "server",
        host: "node", runtime: "value" }),
    ];
    const findings = evaluateWorkspaceGraph({ nodes, edges: [...acyclic, ...secondRoot] }).filter(({ ruleId }) => ruleId === "DEPS-005");
    expect(findings).toHaveLength(1);
    expect(findings[0].chain).toEqual(["apps/server/src/a.js", "apps/server/src/b.js", "apps/server/src/a.js"]);
  });

  it("returns no findings for malformed graph envelopes and tolerates incomplete edges", () => {
    expect(evaluateWorkspaceGraph(null)).toEqual([]);
    expect(evaluateWorkspaceGraph({ nodes: [], edges: [null, {}, { status: "unknown" }] })).toEqual([]);
  });
});
