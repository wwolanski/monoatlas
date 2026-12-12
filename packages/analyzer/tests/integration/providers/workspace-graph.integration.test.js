/*
 * @scenario-id monoatlas-analyzer-providers-workspace-graph
 * @targets package:analyzer
 * @scenario emits controlled diagnostics with location and graph evidence
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: emits controlled diagnostics with location and graph evidence
 */

import { describe, expect, it } from "vitest";

import { checkWorkspaceGraph } from "#src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js";

const nodes = [
  { id: "$root", root: ".", manifestPath: "package.json", manifest: { name: "repo" }, owner: { kind: "repository" }, managed: true },
  { id: "client", root: "apps/client", manifestPath: "apps/client/package.json", manifest: { name: "@shop/client", dependencies: {}, devDependencies: { "@shop/contracts": "workspace:*" } }, owner: { kind: "application", applicationId: "client", workspaceId: "client" }, managed: true },
  { id: "contracts", root: "packages/contracts", manifestPath: "packages/contracts/package.json", manifest: { name: "@shop/contracts", dependencies: {} }, packagePolicy: { allowedDependencies: [] }, owner: { kind: "package", packageId: "contracts", workspaceId: "contracts" }, managed: true },
];

const graph = { nodes, edges: [{
  path: "apps/client/src/use.ts",
  line: 7,
  column: 3,
  specifier: "@shop/contracts",
  kind: "value",
  form: "import",
  fromWorkspaceId: "client",
  toWorkspaceId: "contracts",
  fromOwner: nodes[1].owner,
  toOwner: nodes[2].owner,
  packageName: "@shop/contracts",
  status: "resolved",
  public: true,
  target: "packages/contracts/src/index.ts",
  conditions: [],
  testOnly: false,
}] };

describe("workspace graph diagnostic adapter", () => {
  it("emits controlled diagnostics with location and graph evidence", () => {
    const diagnostics = checkWorkspaceGraph({ graph, root: "/repo" });
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      ruleId: "DEPS-015",
      severity: "error",
      certainty: "static-approximation",
      provider: { id: "monoatlas", rule: "workspace-graph", version: "2" },
      location: { file: "apps/client/src/use.ts", line: 7, column: 3 },
      evidence: { path: "apps/client/src/use.ts", line: 7, column: 3 },
    });
  });

  it("applies enabled, severity, and path exceptions independently", () => {
    expect(checkWorkspaceGraph({ graph, rules: { "DEPS-015": false } })).toEqual([]);
    expect(checkWorkspaceGraph({ graph, rules: { "DEPS-015": { severity: "warning" } } })[0].severity).toBe("warning");
    expect(checkWorkspaceGraph({ graph, rules: { "DEPS-015": { exceptions: ["apps/client/**"] } } })).toEqual([]);
  });

  it("uses owner-local controls for both activation and emitted severity", () => {
    const controls = (path) => path.startsWith("apps/client/")
      ? { "DEPS-015": { severity: "warning" } }
      : { "DEPS-015": false };
    expect(checkWorkspaceGraph({ graph, rulesForPath: controls })[0].severity).toBe("warning");
    expect(checkWorkspaceGraph({
      graph,
      rulesForPath: () => ({ "DEPS-015": { exceptions: ["apps/client/**"] } }),
    })).toEqual([]);
  });

  it("does not emit when the dependency edge is test-only or type-only", () => {
    const testOnly = { ...graph, edges: graph.edges.map((edge) => ({ ...edge, testOnly: true })) };
    const typeOnly = { ...graph, edges: graph.edges.map((edge) => ({ ...edge, kind: "type" })) };
    expect(checkWorkspaceGraph({ graph: testOnly })).toEqual([]);
    expect(checkWorkspaceGraph({ graph: typeOnly })).toEqual([]);
  });

  it("keeps runtime cycle chains at DEPS-005 warning severity and does not report type-only cycles", () => {
    const clientNode = nodes[1];
    const packageNode = nodes[2];
    const runtimeEdges = [
      { ...graph.edges[0], path: "apps/client/src/a.ts", fromWorkspaceId: "client", toWorkspaceId: "contracts", fromOwner: clientNode.owner, toOwner: packageNode.owner, packageName: null },
      { ...graph.edges[0], path: "packages/contracts/src/b.ts", fromWorkspaceId: "contracts", toWorkspaceId: "client", fromOwner: packageNode.owner, toOwner: clientNode.owner, packageName: null },
    ];
    const diagnostics = checkWorkspaceGraph({ graph: { nodes, edges: runtimeEdges } });
    const cycle = diagnostics.find(({ ruleId }) => ruleId === "DEPS-005");
    expect(cycle).toMatchObject({
      severity: "warning",
      evidence: { chain: ["client", "contracts", "client"] },
    });
    const typeOnly = { nodes, edges: runtimeEdges.map((edge) => ({ ...edge, kind: "type" })) };
    expect(checkWorkspaceGraph({ graph: typeOnly }).some(({ ruleId }) => ruleId === "DEPS-005")).toBe(false);
  });

  it("reports controlled same-workspace source cycles with a host-specific file chain", () => {
    const packageNode = nodes[2];
    const sourceEdges = [
      { ...graph.edges[0], path: "packages/contracts/src/a.js", line: 2, specifier: "./b.js", target: "packages/contracts/src/b.js",
        sourceTarget: "packages/contracts/src/b.js", fromWorkspaceId: "contracts", toWorkspaceId: "contracts",
        fromOwner: packageNode.owner, toOwner: packageNode.owner, host: "node", runtime: "value", packageName: null },
      { ...graph.edges[0], path: "packages/contracts/src/b.js", line: 3, specifier: "./a.js", target: "packages/contracts/src/a.js",
        sourceTarget: "packages/contracts/src/a.js", fromWorkspaceId: "contracts", toWorkspaceId: "contracts",
        fromOwner: packageNode.owner, toOwner: packageNode.owner, host: "node", runtime: "value", packageName: null },
    ];
    const sourceGraph = { nodes, edges: sourceEdges };
    const diagnostics = checkWorkspaceGraph({ graph: sourceGraph, root: "/repo" });
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      ruleId: "DEPS-005",
      severity: "warning",
      location: { file: "packages/contracts/src/b.js", line: 3 },
      evidence: {
        chain: ["packages/contracts/src/a.js", "packages/contracts/src/b.js", "packages/contracts/src/a.js"],
        steps: [
          { path: "packages/contracts/src/a.js", target: "packages/contracts/src/b.js", host: "node" },
          { path: "packages/contracts/src/b.js", target: "packages/contracts/src/a.js", host: "node" },
        ],
      },
    });
    expect(checkWorkspaceGraph({ graph: sourceGraph, root: "/repo", rules: { "DEPS-005": false } })).toEqual([]);
    expect(checkWorkspaceGraph({ graph: sourceGraph, root: "/repo", rules: { "DEPS-005": { exceptions: ["packages/contracts/**"] } } })).toEqual([]);
  });

  it("rejects undeclared adapter options rather than silently ignoring controls", () => {
    expect(() => checkWorkspaceGraph({ graph, rules: { "DEPS-015": { options: { scope: "all" } } } }))
      .toThrow(/DEPS-015.*options does not accept options/);
  });

  it("applies BOUNDARY-045 controls and reports the browser-to-builtin chain", () => {
    const browserPackage = { ...nodes[2], capabilities: ["browser"], packageContract: { kind: "browser", distribution: "source", entries: {
      ".": { source: "src/index.js", capabilities: ["browser"], kind: "runtime" },
    } } };
    const browserGraph = { nodes: [browserPackage], edges: [{ path: "packages/contracts/src/index.js", line: 2, host: "browser", kind: "value",
      runtime: "value", status: "builtin", specifier: "node:fs", target: "node:fs", packageName: null }], packageContractFacts: {
      entries: [{ workspaceId: "contracts", key: ".", host: "browser", resolverHost: "browser", entry: browserPackage.packageContract.entries["."],
        sourceTarget: "packages/contracts/src/index.js", status: "resolved" }],
    } };
    const diagnostic = checkWorkspaceGraph({ graph: browserGraph, root: "/repo" });
    expect(diagnostic).toHaveLength(1);
    expect(diagnostic[0]).toMatchObject({ ruleId: "BOUNDARY-045", location: { file: "packages/contracts/src/index.js", line: 2 },
      evidence: { chain: [{ path: "packages/contracts/src/index.js", specifier: "node:fs" }] } });
    expect(checkWorkspaceGraph({ graph: browserGraph, root: "/repo", rules: { "BOUNDARY-045": false } })).toEqual([]);
    expect(checkWorkspaceGraph({ graph: browserGraph, root: "/repo", rules: { "BOUNDARY-045": { severity: "warning" } } })[0].severity).toBe("warning");
    expect(checkWorkspaceGraph({ graph: browserGraph, root: "/repo", rules: { "BOUNDARY-045": { exceptions: ["packages/contracts/**"] } } })).toEqual([]);
  });
});
