import { describe, expect, it } from "vitest";

import { resolveWorkspaceAnalysisScope } from "#src/features/analysis/domain/analysis-scope.js";

type ScopeInput = NonNullable<Parameters<typeof resolveWorkspaceAnalysisScope>[0]>;
type Inventory = NonNullable<ScopeInput["inventory"]>;
type Graph = NonNullable<ScopeInput["graph"]>;
type Owner = NonNullable<Inventory["nodes"][number]["owner"]>;
type ScopeModel = NonNullable<ScopeInput["model"]>;
type TestOwner = Owner & { workspaceId?: string };
type TestNode = Inventory["nodes"][number] & {
  owner?: TestOwner | null;
  manifest?: { name?: string; dependencies?: Record<string, string> };
};
type TestEdge = Omit<Graph["edges"][number], "toWorkspaceId" | "packageName"> & {
  kind?: string;
  line?: number;
  column?: number;
  toWorkspaceId?: string | null;
  packageName?: string | null;
};
type TestGraph = Omit<Graph, "edges"> & { edges: TestEdge[] };

const owner = (kind: "application" | "package", id: string): TestOwner => ({
  kind,
  workspaceId: id,
  ...(kind === "application" ? { applicationId: id } : { packageId: id }),
});

const nodes: TestNode[] = [
  { id: "$root", root: ".", managed: true, owner: { kind: "repository" }, manifest: { name: "repo" } },
  { id: "contracts", root: "packages/contracts", managed: true, owner: owner("package", "contracts"),
    manifest: { name: "@shop/contracts", dependencies: {} },
    packageContract: { entries: { ".": { source: "src/index.ts" } } } },
  { id: "api", root: "apps/api", managed: true, owner: owner("application", "api"),
    manifest: { name: "@shop/api", dependencies: { "@shop/contracts": "workspace:*" } } },
  { id: "web", root: "apps/web", managed: true, owner: owner("application", "web"),
    manifest: { name: "@shop/web", dependencies: {} } },
  { id: "shell", root: "apps/shell", managed: true, owner: owner("application", "shell"),
    manifest: { name: "@shop/shell", dependencies: {} } },
  { id: "other", root: "packages/other", managed: true, owner: owner("package", "other"),
    manifest: { name: "@shop/other", dependencies: {} } },
  { id: "legacy", root: "legacy", managed: false, owner: null, manifest: { name: "legacy" } },
];
const inventory: Inventory = { nodes };
const graph: TestGraph = {
  nodes,
  edges: [
    { status: "resolved", runtime: "erased", kind: "type", fromWorkspaceId: "api", toWorkspaceId: "contracts" },
    { status: "resolved", runtime: "value", kind: "value", fromWorkspaceId: "web", toWorkspaceId: "api" },
    { status: "resolved", runtime: "value", kind: "value", fromWorkspaceId: "shell", toWorkspaceId: "web" },
  ],
  manifests: [{ fromWorkspaceId: "api", toWorkspaceId: "contracts", name: "@shop/contracts" }],
  unknown: [], errors: [], prerequisites: [],
};
const incompleteGraphCases: Array<[Partial<TestGraph>, string]> = [
  [{ unknown: [{ reason: "computed import" }] }, "workspace-graph-has-unknown-facts"],
  [{ errors: [{ code: "read-error" }] }, "workspace-graph-has-errors"],
  [{ prerequisites: [{ code: "missing-artifact" }] }, "workspace-graph-has-prerequisites"],
  [{ edges: [{ status: "resolved", fromWorkspaceId: "web", toWorkspaceId: "vanished" }] }, "workspace-graph-has-unknown-target"],
  [{ edges: [{ status: "unresolved", fromWorkspaceId: "web", toWorkspaceId: null, packageName: null }] }, "workspace-graph-has-unknown-target"],
  [{ edges: [{ status: "missing-artifact", fromWorkspaceId: "api", toWorkspaceId: "contracts", path: "packages/contracts/src/index.js", specifier: "@shop/contracts" }] }, "workspace-graph-has-unknown-target"],
];

describe("workspace analysis scope", () => {
  it("includes declared style consumers in affected analysis and preserves a reason for unobserved stylesheets", () => {
    const request = { mode: "affected", paths: ["packages/other/src/theme.css"] };
    const selected = resolveWorkspaceAnalysisScope({ request, inventory, graph, relationships: [{ provider: "other", consumer: "web" }] });
    expect(selected.selectedWorkspaceIds).toEqual(["$root", "other", "shell", "web"]);
    const conservative = resolveWorkspaceAnalysisScope({ request, inventory, graph, additionalAffectedReasons: ["style graph incomplete"] });
    expect(conservative.full).toBe(true);
    expect(conservative.fallbackReasons).toContain("style graph incomplete");
  });
  it("defaults to full and keeps the repository owner selected separately", () => {
    const scope = resolveWorkspaceAnalysisScope({ inventory, graph });
    expect(scope).toMatchObject({
      apiVersion: "monoatlas.workspace-analysis-scope/v1", mode: "full", requested: null,
      selectedWorkspaceIds: ["$root", "api", "contracts", "other", "shell", "web"],
      omittedWorkspaceIds: [], fallbackReasons: [], full: true,
    });
  });

  it("selects only explicit managed owners and reports omitted owners", () => {
    const scope = resolveWorkspaceAnalysisScope({ request: { mode: "selected", owners: ["web"] }, inventory });
    expect(scope.selectedWorkspaceIds).toEqual(["$root", "web"]);
    expect(scope.omittedWorkspaceIds).toEqual(["api", "contracts", "other", "shell"]);
    expect(scope.fallbackReasons).toEqual([]);
  });

  it.each([
    ["application:api", "api"],
    ["contracts", "contracts"],
  ] as const)("resolves qualified owner selector %s while preserving workspace selectors", (selector, workspaceId) => {
    const scope = resolveWorkspaceAnalysisScope({ request: { mode: "selected", owners: [selector] }, inventory });
    expect(scope.requested).toEqual({ mode: "selected", owners: [selector] });
    expect(scope.selectedWorkspaceIds).toEqual(["$root", workspaceId]);
  });

  it("resolves the package selector separately when its ID matches an application ID", () => {
    const packageNode: TestNode = { id: "api-package", root: "packages/api", managed: true, owner: owner("package", "api"),
      manifest: { name: "@shop/api-contracts", dependencies: {} } };
    const sharedInventory: Inventory = { nodes: [...nodes, packageNode] };
    const applicationScope = resolveWorkspaceAnalysisScope({
      request: { mode: "selected", owners: ["application:api"] }, inventory: sharedInventory,
    });
    const packageScope = resolveWorkspaceAnalysisScope({
      request: { mode: "selected", owners: ["package:api"] }, inventory: sharedInventory,
    });
    expect(applicationScope.selectedWorkspaceIds).toEqual(["$root", "api"]);
    expect(packageScope.selectedWorkspaceIds).toEqual(["$root", "api-package"]);
  });

  it("closes transitively over type/runtime imports and manifest dependencies", () => {
    const scope = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["packages/contracts/src/types.ts"] }, inventory, graph });
    expect(scope.selectedWorkspaceIds).toEqual(["$root", "api", "contracts", "shell", "web"]);
    expect(scope.omittedWorkspaceIds).toEqual(["other"]);
    expect(scope.fallbackReasons).toEqual([]);
  });

  it("includes consumers when an explicitly affected input is a resolved ignored dependency", () => {
    const dependencyGraph: TestGraph = {
      ...graph,
      edges: [...graph.edges, {
        status: "resolved", fromWorkspaceId: "web", toWorkspaceId: null,
        path: "apps/web/src/page.ts", specifier: "../../shared/ignored.ts",
        sourceTarget: "shared/ignored.ts",
      }],
    };
    const scope = resolveWorkspaceAnalysisScope({
      request: { mode: "affected", paths: ["shared/ignored.ts"] }, inventory, graph: dependencyGraph,
    });
    expect(scope.selectedWorkspaceIds).toEqual(["$root", "shell", "web"]);
    expect(scope.omittedWorkspaceIds).toEqual(["api", "contracts", "other"]);
    expect(scope.fallbackReasons).toEqual([]);
  });

  it("adds declared public operation and contract consumers without requiring a source edge", () => {
    const model: ScopeModel = {
      packages: [{ id: "contracts", root: "packages/contracts", workspaceId: "contracts",
        contract: { entries: { ".": { source: "src/index.ts" } } } }],
      applications: [{ id: "api", workspaceId: "api" }, { id: "web", workspaceId: "web" }],
      system: {
        contracts: { notes: { owner: "contracts", publicEntry: "." } },
        operations: { create: { owner: "api", contract: { id: "notes" } } },
        consumers: { list: { owner: "web", contract: "notes", publicEntry: "." } },
      },
    };
    const sparseGraph: Graph = { ...graph, edges: [], manifests: [] };
    const scope = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["apps/api/src/route.ts"] }, inventory, graph: sparseGraph, model });
    expect(scope.selectedWorkspaceIds).toEqual(["$root", "api", "contracts", "web"]);
    expect(scope.omittedWorkspaceIds).toEqual(["other", "shell"]);
  });

  it("includes registered consumers when an affected path is a public system contract source", () => {
    const model: ScopeModel = {
      packages: [{ id: "contracts", root: "packages/contracts", workspaceId: "contracts",
        contract: { entries: { ".": { source: "src/index.ts" } } } }],
      applications: [{ id: "api", workspaceId: "api" }, { id: "web", workspaceId: "web" }],
      system: {
        contracts: { notes: { owner: "contracts", publicEntry: ".", schemas: { note: { source: "packages/contracts/schemas/note.json" } } } },
        operations: { create: { owner: "api", contract: { id: "notes" } } },
        consumers: { list: { owner: "web", contract: "notes", publicEntry: "." } },
      },
    };
    const sparseGraph: Graph = { ...graph, edges: [], manifests: [] };
    const scope = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["packages/contracts/src/index.ts"] }, inventory, graph: sparseGraph, model });
    expect(scope.selectedWorkspaceIds).toEqual(["$root", "api", "contracts", "web"]);
    expect(scope.omittedWorkspaceIds).toEqual(["other", "shell"]);
  });

  it.each([
    ["packages/contracts/package.json", "workspace-manifest-change"],
    ["pnpm-lock.yaml", "lockfile-change"],
    ["apps/api/tsconfig.json", "configuration-or-tooling-change"],
    ["packages/other/tsconfig.build.json", "configuration-or-tooling-change"],
    ["apps/web/webpack.config.js", "configuration-or-tooling-change"],
    ["apps/web/babel.config.cjs", "configuration-or-tooling-change"],
    [".monoatlas/config.yaml", "configuration-or-tooling-change"],
    [".monoatlas/config/applications/web.yaml", "configuration-or-tooling-change"],
  ] as const)("falls back to full for broad input %s", (path, reason) => {
    const scope = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: [path] }, inventory, graph });
    expect(scope.full).toBe(true);
    expect(scope.selectedWorkspaceIds).toEqual(["$root", "api", "contracts", "other", "shell", "web"]);
    expect(scope.fallbackReasons).toContain(reason);
  });

  it("keeps .gitignore as a broad tooling change regardless of selection policy", () => {
    const scope = resolveWorkspaceAnalysisScope({
      request: { mode: "affected", paths: ["apps/web/.gitignore"] }, inventory, graph,
    });
    expect(scope.full).toBe(true);
    expect(scope.selectedWorkspaceIds).toEqual(["$root", "api", "contracts", "other", "shell", "web"]);
    expect(scope.fallbackReasons).toContain("configuration-or-tooling-change");
  });

  it.each(incompleteGraphCases)("falls back to full when graph evidence is incomplete (%s)", (change, reason) => {
    const changedGraph: TestGraph = { ...graph, ...change };
    const scope = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["apps/web/src/page.ts"] }, inventory, graph: changedGraph });
    expect(scope.full).toBe(true);
    expect(scope.fallbackReasons).toContain(reason);
  });

  it("keeps external unresolved imports out of affected-scope fallback and reports the evidence", () => {
    const edge = { status: "unknown", runtime: "value", fromWorkspaceId: "other", toWorkspaceId: null,
      path: "packages/other/src/index.js", specifier: "external-library", packageName: "external-library", reason: "Package is not installed." } satisfies TestEdge;
    const scopedGraph: TestGraph = { ...graph, edges: [...graph.edges, edge], unknown: [edge],
      prerequisites: [{ stage: "workspace-resolver", code: "unresolved", field: edge.path, specifier: "external-library" }] };
    const scope = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["apps/web/src/page.ts"] }, inventory, graph: scopedGraph });

    expect(scope.full).toBe(false);
    expect(scope.selectedWorkspaceIds).toEqual(["$root", "shell", "web"]);
    expect(scope.fallbackReasons).toEqual([]);
    expect(scope.fallbackFacts).toEqual([]);
    expect(scope.ruledOutFacts).toContainEqual(expect.objectContaining({
      path: edge.path, workspaceId: "other", specifier: "external-library", conclusion: "external-package",
    }));
  });

  it("identifies the unresolved import that can change affected scope", () => {
    const edge = { status: "unknown", fromWorkspaceId: "other", toWorkspaceId: null,
      path: "packages/other/src/index.js", specifier: null, packageName: null, reason: "Computed module specifier." } satisfies TestEdge;
    const scope = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["apps/web/src/page.ts"] }, inventory,
      graph: { ...graph, edges: [...graph.edges, edge], unknown: [edge] } });

    expect(scope.full).toBe(true);
    expect(scope.fallbackReasons).toContain("workspace-graph-has-unknown-target");
    expect(scope.fallbackFacts).toContainEqual(expect.objectContaining({
      path: edge.path, workspaceId: "other", specifier: null, reason: "Computed module specifier.",
    }));
  });

  it("includes known type-resolution workspace targets even when the value edge is unresolved", () => {
    const edge = { status: "unresolved", fromWorkspaceId: "other", toWorkspaceId: null,
      path: "packages/other/src/index.ts", specifier: "external-library", packageName: "external-library", host: "node",
      typeResolution: { status: "resolved", toWorkspaceId: "contracts" } } satisfies TestEdge;
    const scope = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["packages/contracts/src/index.ts"] }, inventory,
      graph: { ...graph, edges: [...graph.edges, edge], unknown: [edge] } });

    expect(scope.fallbackReasons).toEqual([]);
    expect(scope.selectedWorkspaceIds).toContain("other");
    expect(scope.ruledOutFacts).toContainEqual(expect.objectContaining({
      path: edge.path, host: "node", conclusion: "external-package",
    }));
  });

  it("normalizes separators and Unicode to NFC while preserving case-sensitive paths", () => {
    const unicodeInventory: Inventory = { nodes: [
      { id: "$root", root: ".", managed: true },
      { id: "cafe", root: "packages/café", managed: true },
      { id: "other", root: "packages/other", managed: true },
    ] };
    const unicodeGraph: Graph = { nodes: unicodeInventory.nodes, edges: [], manifests: [], unknown: [], errors: [], prerequisites: [] };
    const normalized = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["packages\\cafe\u0301\\src\\index.ts"] }, inventory: unicodeInventory, graph: unicodeGraph });
    expect(normalized.selectedWorkspaceIds).toEqual(["$root", "cafe"]);
    const caseMismatch = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["Packages/café/src/index.ts"] }, inventory: unicodeInventory, graph: unicodeGraph });
    expect(caseMismatch.full).toBe(true);
    expect(caseMismatch.fallbackReasons).toContain("changed-path-case-mismatch");
  });

  it("falls back for unknown and unmanaged path ownership, including deleted paths", () => {
    const unknown = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["new-app/src/index.ts"] }, inventory, graph });
    const unmanaged = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["legacy/src/index.ts"] }, inventory, graph });
    expect(unknown.fallbackReasons).toContain("changed-path-owner-unknown");
    expect(unmanaged.fallbackReasons).toContain("changed-path-owner-unknown");
    // No filesystem lookup is used: a deleted path still resolves lexically to its declared owner.
    const deleted = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["apps/web/src/deleted.ts"] }, inventory, graph });
    expect(deleted.selectedWorkspaceIds).toContain("web");
  });

  it.each(["../outside.ts", "/absolute/file.ts", "C:\\outside.ts", "apps/./web.ts", "apps//web.ts", ""] as const) (
    "rejects invalid changed path %j", (path) => {
      expect(() => resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: [path] }, inventory, graph }))
        .toThrow(/repository-relative|traversal|empty/);
    });

  it("rejects malformed scope requests and unknown selected owners", () => {
    expect(() => resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: [] }, inventory, graph })).toThrow(/non-empty paths/);
    expect(() => resolveWorkspaceAnalysisScope({ request: { mode: "selected", owners: ["api", "api"] }, inventory })).toThrow(/unique/);
    expect(() => resolveWorkspaceAnalysisScope({ request: { mode: "selected", owners: ["missing"] }, inventory })).toThrow(/unknown managed workspace/);
    expect(() => resolveWorkspaceAnalysisScope({ request: { mode: "selected", owners: ["package:missing"] }, inventory })).toThrow(/unknown managed package owner/);
    expect(() => resolveWorkspaceAnalysisScope({ request: { mode: "selected", owners: ["business-unit:api/orders"] }, inventory })).toThrow(/must use application/);
  });

  it("validates and preserves the affected-scope Git base revision", () => {
    const baseRevision = "a".repeat(40);
    const scope = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["apps/web/src/page.ts"], baseRevision }, inventory, graph });
    expect(scope.requested).toEqual({ mode: "affected", paths: ["apps/web/src/page.ts"], baseRevision });
    expect(() => resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["apps/web/a.ts"], baseRevision: "not-a-hash" }, inventory, graph }))
      .toThrow(/40- or 64-character hexadecimal Git object ID/);
    expect(() => resolveWorkspaceAnalysisScope({ request: { mode: "selected", owners: ["web"], baseRevision }, inventory, graph }))
      .toThrow(/selected scope accepts only mode and owners/);
  });
});
