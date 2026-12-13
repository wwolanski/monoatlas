import { describe, expect, it } from "vitest";

import { evaluatePackageContractGraph, packageContractRuleIds } from "#src/features/architecture/domain/package-contract-graph.js";
import { recognizedContractTypeProviders } from "#src/features/architecture/domain/package-contract.js";

const packages = [
  { id: "browser", root: "packages/browser", owner: { kind: "package", packageId: "browser" }, managed: true,
    manifest: { name: "@shop/browser", devDependencies: {} }, capabilities: ["browser"],
    packageContract: { kind: "browser", distribution: "source", entries: { ".": { source: "src/index.js", capabilities: ["browser"], kind: "runtime" } } } },
  { id: "node-only", root: "packages/node-only", owner: { kind: "package", packageId: "node-only" }, managed: true,
    manifest: { name: "@shop/node-only" }, capabilities: ["node"],
    packageContract: { kind: "node", distribution: "source", entries: { ".": { source: "src/index.js", capabilities: ["node"], kind: "runtime" } } } },
  { id: "tooling", root: "packages/tooling", owner: { kind: "package", packageId: "tooling" }, managed: true,
    manifest: { name: "@shop/tooling" }, capabilities: ["tooling"],
    packageContract: { kind: "tooling", distribution: "source", entries: { ".": { source: "src/index.js", capabilities: ["tooling"], kind: "tooling" } } } },
];

const graph = (edges: Parameters<typeof evaluatePackageContractGraph>[0]["edges"], facts = {}) => ({ nodes: packages, edges, packageContractFacts: {
  entries: [{ workspaceId: "browser", key: ".", host: "browser", entry: packages[0].packageContract.entries["."],
    sourceTarget: "packages/browser/src/index.js", status: "resolved" }],
  ...facts,
} });
const edge = (overrides = {}) => ({ path: "packages/browser/src/index.js", host: "browser", kind: "value", runtime: "value",
  status: "resolved", fromWorkspaceId: "browser", toWorkspaceId: "node-only", packageName: "@shop/node-only",
  specifier: "@shop/node-only", target: "packages/node-only/src/index.js", sourceTarget: "packages/node-only/src/index.js", conditions: ["browser", "import"], ...overrides });

describe("package contract graph evaluation", () => {
  it("activates only rules declared by a package contract", () => {
    expect(packageContractRuleIds(packages[0])).toEqual(["API-015", "BOUNDARY-045", "BOUNDARY-010", "BOUNDARY-046"]);
    expect(packageContractRuleIds({ capabilities: ["browser"] })).toEqual([]);
    expect(packageContractRuleIds({ ...packages[0], packagePolicy: { enabled: false } })).toEqual([]);
  });

  it("reports public manifest subpaths missing from the owning package contract once at the manifest", () => {
    const cataloged = { ...packages[1], manifestPath: "packages/node-only/package.json",
      manifest: { name: "@shop/node-only", exports: {
        ".": "./dist/index.js",
        "./public": { import: "./dist/public.js", require: "./dist/public.cjs" },
        "./private": null,
      } },
      packageContract: { kind: "node", distribution: "source", entries: {
        ".": { source: "src/index.js", capabilities: ["node"], kind: "runtime" },
      } } };
    const importer = edge({ fromWorkspaceId: "client", toWorkspaceId: cataloged.id, packageName: "@shop/node-only",
      specifier: "@shop/node-only/public", path: "apps/client/src/first.js", line: 5 });
    const secondImport = { ...importer, path: "apps/client/src/second.js", line: 2 };
    const result = evaluatePackageContractGraph({ nodes: [cataloged], edges: [secondImport, importer], packageContractFacts: {
      publicExports: [{ workspaceId: cataloged.id, key: ".", manifestKey: "." },
        { workspaceId: cataloged.id, key: "./public", manifestKey: "./public" }],
    } });
    expect(result.findings).toEqual([expect.objectContaining({
      ruleId: "API-015",
      path: "packages/node-only/package.json",
      details: expect.stringContaining('publishes "./public" without a matching package contract entry'),
      chain: [expect.objectContaining({ path: "apps/client/src/first.js", line: 5 })],
    })]);
    expect(result.unknown.filter(({ rule }) => rule === "API-015")).toEqual([]);
  });

  it("checks expanded wildcard keys against the contract and ignores explicitly closed keys", () => {
    const cataloged = { ...packages[1], manifestPath: "packages/node-only/package.json",
      manifest: { name: "@shop/node-only", exports: { "./icons/*": "./dist/icons/*.js", "./closed": null,
        "./conditional": { custom: 42 } } },
      packageContract: { kind: "node", distribution: "source", entries: {
        "./icons/add": { source: "src/icons/add.js", capabilities: ["node"], kind: "runtime" },
      } } };
    const missingWildcardImport = edge({ fromWorkspaceId: "client", toWorkspaceId: cataloged.id, packageName: "@shop/node-only",
      specifier: "@shop/node-only/icons/remove", path: "apps/client/src/icons.js" });
    const catalogedWildcardImport = { ...missingWildcardImport, specifier: "@shop/node-only/icons/add", path: "apps/client/src/add-icon.js" };
    const closedImport = { ...missingWildcardImport, specifier: "@shop/node-only/closed" };
    const result = evaluatePackageContractGraph({ nodes: [cataloged], edges: [catalogedWildcardImport, missingWildcardImport, closedImport], packageContractFacts: {
      publicExports: [{ workspaceId: cataloged.id, key: "./icons/add", manifestKey: "./icons/*" },
        { workspaceId: cataloged.id, key: "./icons/remove", manifestKey: "./icons/*" }],
      unknown: [{ rule: "API-015", workspaceId: cataloged.id, exportKey: "./icons/*",
        reason: "No observed package file matches this wildcard target; generated or ignored artifacts may be omitted." }],
    } });
    expect(result.findings.map(({ ruleId, details }) => [ruleId, details])).toEqual([
      ["API-015", expect.stringContaining('publishes "./icons/remove" without a matching package contract entry')],
    ]);
    expect(result.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({ rule: "API-015", workspaceId: cataloged.id, exportKey: "./icons/*" }),
    ]));
    expect(result.findings).not.toContainEqual(expect.objectContaining({ details: expect.stringContaining('"./closed"') }));
  });

  it("does not activate export coverage outside a managed package with an enabled policy and explicit catalog", () => {
    const packageWithPublicExport = { ...packages[1], manifestPath: "packages/node-only/package.json",
      manifest: { name: "@shop/node-only", exports: { "./public": "./dist/public.js" } },
      packageContract: { kind: "node", distribution: "source", entries: { ".": { source: "src/index.js", capabilities: ["node"], kind: "runtime" } } } };
    const disabled = { ...packageWithPublicExport, packagePolicy: { enabled: false } };
    const unmanaged = { ...packageWithPublicExport, managed: false };
    const noCatalog = { ...packageWithPublicExport, packageContract: undefined };
    for (const node of [disabled, unmanaged, noCatalog]) {
      expect(evaluatePackageContractGraph({ nodes: [node], edges: [], packageContractFacts: {} }).findings).toEqual([]);
    }
  });

  it("follows host-specific browser value edges through the selected entry to Node-only packages and builtins", () => {
    const direct = evaluatePackageContractGraph(graph([edge()])).findings;
    expect(direct.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-045"]);
    expect(direct[0].chain).toHaveLength(1);
    const transitive = evaluatePackageContractGraph(graph([
      edge({ toWorkspaceId: "browser", packageName: null, specifier: "./next.js", sourceTarget: "packages/browser/src/next.js", target: "packages/browser/src/next.js" }),
      edge({ path: "packages/browser/src/next.js", toWorkspaceId: "node-only" }),
    ])).findings;
    expect(transitive[0]).toMatchObject({ ruleId: "BOUNDARY-045", path: "packages/browser/src/next.js", chain: [{ path: "packages/browser/src/index.js" }, { path: "packages/browser/src/next.js" }] });
    const builtin = evaluatePackageContractGraph(graph([edge({ status: "builtin", toWorkspaceId: null, target: "node:fs", specifier: "node:fs", packageName: null })])).findings;
    expect(builtin[0].ruleId).toBe("BOUNDARY-045");
    const clientEdge = edge({ path: "apps/web/src/main.ts", status: "builtin", target: "node:fs", specifier: "node:fs", packageName: null, toWorkspaceId: null });
    const client = evaluatePackageContractGraph({ nodes: [], edges: [clientEdge], packageContractFacts: {
      browserRoots: [{ workspaceId: "web", owner: { kind: "application" }, path: "apps/web/src/main.ts", host: "browser" }],
    } });
    expect(client.findings[0].ruleId).toBe("BOUNDARY-045");
  });

  it("selects browser-boundary entries by the imported subpath even when package capabilities are shared", () => {
    const shared = { ...packages[1], capabilities: ["browser", "node"], packageContract: { kind: "pure", distribution: "source",
      entries: {
        "./node": { source: "src/shared.js", capabilities: ["node"], kind: "runtime" },
        "./browser": { source: "src/shared.js", capabilities: ["browser"], kind: "runtime" },
      } } };
    const importedNodeSubpath = edge({ path: "apps/web/src/main.js", toWorkspaceId: shared.id, packageName: "@shop/node-only", specifier: "@shop/node-only/node",
      sourceTarget: "packages/node-only/src/shared.js", target: "packages/node-only/src/shared.js" });
    const result = evaluatePackageContractGraph({ nodes: [shared], edges: [importedNodeSubpath], packageContractFacts: {
      browserRoots: [{ workspaceId: "web", owner: { kind: "application", applicationId: "web" }, path: "apps/web/src/main.js", host: "browser" }],
    } });
    expect(result.findings.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-045"]);
  });

  it("reports runtime reachability to tooling entries but leaves test-support to BOUNDARY-010", () => {
    const source = { ...packages[0], capabilities: ["node"], packageContract: { ...packages[0].packageContract,
      entries: { ".": { source: "src/index.js", capabilities: ["node"], kind: "runtime" } } } };
    const toolingEdge = edge({ toWorkspaceId: "tooling", packageName: "@shop/tooling", specifier: "@shop/tooling",
      host: "node", sourceTarget: "packages/tooling/src/index.js", target: "packages/tooling/src/index.js" });
    const sourceFact = { workspaceId: "browser", key: ".", host: "node", entry: source.packageContract.entries["."], sourceTarget: "packages/browser/src/index.js", status: "resolved" };
    const toolingFacts = { entries: [sourceFact, { workspaceId: "tooling", key: ".", host: "node", entry: packages[2].packageContract.entries["."], sourceTarget: "packages/tooling/src/index.js", status: "resolved" }] };
    const evaluated = evaluatePackageContractGraph({ nodes: [source, packages[2]], edges: [toolingEdge], packageContractFacts: toolingFacts });
    expect(evaluated.findings.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-046"]);
    const testSupport = { ...packages[2], packageContract: { ...packages[2].packageContract,
      entries: { ".": { source: "src/index.js", capabilities: ["tooling"], kind: "test-support" } } } };
    const facts = { entries: [sourceFact, { workspaceId: "tooling", key: ".", host: "node", entry: testSupport.packageContract.entries["."], sourceTarget: "packages/tooling/src/index.js", status: "resolved" }],
      testOnlyPaths: ["packages/tooling/src/index.js"] };
    expect(evaluatePackageContractGraph({ nodes: [source, testSupport], edges: [toolingEdge], packageContractFacts: facts }).findings.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-010"]);
  });

  it("checks production application roots for tooling and actual test-only targets", () => {
    const toolingEdge = edge({ path: "apps/api/src/main.js", host: "node", toWorkspaceId: "tooling", packageName: "@shop/tooling",
      specifier: "@shop/tooling", sourceTarget: "packages/tooling/src/index.js", target: "packages/tooling/src/index.js" });
    const productionRoot = { workspaceId: "api", owner: { kind: "application", applicationId: "api" }, path: "apps/api/src/main.js", host: "node" };
    const facts = { productionRoots: [productionRoot], entries: [{ workspaceId: "tooling", key: ".", host: "tooling", resolverHost: "node",
      entry: packages[2].packageContract.entries["."], sourceTarget: "packages/tooling/src/index.js", status: "resolved" }] };
    expect(evaluatePackageContractGraph({ nodes: [packages[2]], edges: [toolingEdge], packageContractFacts: facts }).findings.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-046"]);
    const testEdge = { ...toolingEdge, toWorkspaceId: "api", packageName: null, specifier: "./test-helper.js",
      target: "apps/api/src/test-helper.js", sourceTarget: "apps/api/src/test-helper.js" };
    expect(evaluatePackageContractGraph({ nodes: [], edges: [testEdge], packageContractFacts: { productionRoots: [productionRoot], testOnlyPaths: ["apps/api/src/test-helper.js"] } }).findings.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-010"]);

    const supportPackage = { ...packages[2], packageContract: { ...packages[2].packageContract,
      entries: { "./support": { source: "src/support.js", capabilities: ["tooling"], kind: "test-support" } } } };
    const supportEdge = { ...toolingEdge, toWorkspaceId: supportPackage.id, packageName: "@shop/tooling", specifier: "@shop/tooling/support",
      target: "packages/tooling/src/support.js", sourceTarget: "packages/tooling/src/support.js" };
    const supportFacts = { productionRoots: [productionRoot], entries: [{ workspaceId: supportPackage.id, key: "./support", host: "tooling",
      resolverHost: "node", entry: supportPackage.packageContract.entries["./support"], sourceTarget: "packages/tooling/src/support.js", status: "resolved" }] };
    expect(evaluatePackageContractGraph({ nodes: [supportPackage], edges: [supportEdge], packageContractFacts: supportFacts }).findings.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-010"]);
  });

  it.each(["missing-artifact", "blocked"])('preserves %s transitive uncertainty for an activated application rule', (status) => {
    const productionRoot = { workspaceId: "api", owner: { kind: "application", applicationId: "api" }, path: "apps/api/src/main.js", host: "node" };
    const unresolved = edge({ path: productionRoot.path, host: "node", fromWorkspaceId: "api", toWorkspaceId: "tooling", status,
      reason: `Cannot traverse ${status} target`, runtime: "value" });
    const result = evaluatePackageContractGraph({ nodes: [packages[2]], edges: [unresolved], packageContractFacts: { productionRoots: [productionRoot] } });
    expect(result.findings).toEqual([]);
    expect(result.unknown).toEqual(expect.arrayContaining([expect.objectContaining({ rule: "BOUNDARY-046", workspaceId: "api",
      owner: productionRoot.owner, path: productionRoot.path, reason: `Cannot traverse ${status} target` })]));
  });

  it("reports recognized framework leaks and published declaration dependencies only on public type paths", () => {
    const contracts = { ...packages[0], packageContract: { kind: "contracts", distribution: "publishable",
      entries: { ".": { source: "src/index.d.ts", capabilities: ["node"], kind: "types" } },
    }, manifest: { name: "@shop/browser", devDependencies: { "@prisma/client": "^1" } } };
    const typeEdge = edge({ path: "packages/browser/src/index.d.ts", host: "node", kind: "type", runtime: "erased",
      packageName: "@prisma/client", specifier: "@prisma/client", target: "/workspace/node_modules/@prisma/client/index.d.ts",
      sourceTarget: null, toWorkspaceId: null });
    const evaluated = evaluatePackageContractGraph({ nodes: [contracts], edges: [typeEdge], packageContractFacts: {
      entries: [{ workspaceId: "browser", key: ".", host: "node", entry: contracts.packageContract.entries["."], sourceTarget: "packages/browser/src/index.d.ts", status: "resolved" }],
      declarationEntries: [{ workspaceId: "browser", key: ".", host: "node", entry: contracts.packageContract.entries["."], sourceTarget: "packages/browser/src/index.d.ts", status: "resolved" }],
      typeLeaks: [{ workspaceId: "browser", path: "packages/browser/src/index.d.ts", host: "node", packageName: "@prisma/client", symbol: "PrismaUser", line: 3 }],
      declarationEdges: [{ workspaceId: "browser", surfaceWorkspaceId: "browser", host: "node", path: "packages/browser/src/index.d.ts", packageName: "@prisma/client", specifier: "@prisma/client", status: "resolved", kind: "type", chain: [{ path: "packages/browser/src/index.d.ts", specifier: "@prisma/client" }] }],
    } });
    expect(evaluated.findings.map(({ ruleId }) => ruleId)).toEqual(["API-007", "DEPS-016"]);
    expect(evaluatePackageContractGraph({ nodes: [contracts], edges: [], packageContractFacts: {
      entries: [{ workspaceId: "browser", key: ".", host: "node", entry: contracts.packageContract.entries["."], sourceTarget: "packages/browser/src/index.d.ts", status: "resolved" }],
      declarationEntries: [{ workspaceId: "browser", key: ".", host: "node", entry: contracts.packageContract.entries["."], sourceTarget: "packages/browser/src/index.d.ts", status: "resolved" }],
    } }).findings).toEqual([]);
  });

  it("keeps the API-007 provider catalog in the domain evaluator and requires production declarations even without a dev declaration", () => {
    expect(recognizedContractTypeProviders).toEqual(["fastify", "express", "@prisma/client", "prisma", "typeorm", "sequelize"]);
    const publishable = { ...packages[0], packageContract: { kind: "pure", distribution: "publishable",
      entries: { ".": { source: "src/index.d.ts", capabilities: ["node"], kind: "types" } } },
      manifest: { name: "@shop/browser", devDependencies: {} } };
    const facts = { entries: [{ workspaceId: "browser", key: ".", host: "node", entry: publishable.packageContract.entries["."], sourceTarget: "packages/browser/src/index.d.ts", status: "resolved" }],
      declarationEntries: [{ workspaceId: "browser", key: ".", host: "node", entry: publishable.packageContract.entries["."], target: "packages/browser/dist/index.d.ts", status: "resolved" }],
      declarationEdges: [{ workspaceId: "browser", surfaceWorkspaceId: "browser", host: "node", path: "packages/browser/dist/index.d.ts", packageName: "@types/node", specifier: "@types/node", status: "resolved", kind: "type" }] };
    expect(evaluatePackageContractGraph({ nodes: [publishable], edges: [], packageContractFacts: facts }).findings.map(({ ruleId }) => ruleId)).toEqual(["DEPS-016"]);
  });

  it("checks DEPS-016 against the owning workspace of each reachable declaration", () => {
    const root = { ...packages[0], packageContract: { kind: "pure", distribution: "publishable",
      entries: { ".": { source: "src/index.d.ts", capabilities: ["node"], kind: "types" } } }, manifest: { name: "@shop/contracts", dependencies: { "@shop/common": "workspace:*" } } };
    const common = { ...packages[1], manifest: { name: "@shop/common", dependencies: { fastify: "^1" }, devDependencies: {} }, packageContract: undefined };
    const facts = { entries: [{ workspaceId: root.id, key: ".", host: "node", entry: root.packageContract.entries["."], sourceTarget: "packages/browser/src/index.d.ts", status: "resolved" }],
      declarationEntries: [{ workspaceId: root.id, key: ".", host: "node", entry: root.packageContract.entries["."], target: "packages/browser/dist/index.d.ts", status: "resolved" }],
      declarationEdges: [{ workspaceId: common.id, surfaceWorkspaceId: root.id, host: "node", path: "packages/node-only/dist/index.d.ts", packageName: "fastify", specifier: "fastify", status: "resolved", kind: "type" }] };
    expect(evaluatePackageContractGraph({ nodes: [root, common], edges: [], packageContractFacts: facts }).findings).toEqual([]);
    const missing = { ...common, manifest: { name: "@shop/common", dependencies: {}, devDependencies: { fastify: "^1" } } };
    expect(evaluatePackageContractGraph({ nodes: [root, missing], edges: [], packageContractFacts: facts }).findings.map(({ ruleId }) => ruleId)).toEqual(["DEPS-016"]);
  });

  it("keeps unknown conditions and missing artifacts separate from rule violations", () => {
    const result = evaluatePackageContractGraph({ nodes: packages, edges: [], packageContractFacts: {
      entries: [{ workspaceId: "browser", key: ".", host: "browser", entry: packages[0].packageContract.entries["."], status: "unknown", reason: "Unrecognized package condition: custom." },
        { workspaceId: "browser", key: ".", host: "node", entry: packages[0].packageContract.entries["."], status: "missing-artifact" }],
    } });
    expect(result.findings).toEqual([]);
    expect(result.unknown).toContainEqual(expect.objectContaining({ workspaceId: "browser", reason: "Unrecognized package condition: custom." }));
  });
});
