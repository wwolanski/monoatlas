/*
 * @scenario-id monoatlas-analyzer-repository-workspace-resolution
 * @targets package:analyzer
 * @scenario ignores installer links inside workspace node_modules without following them
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: ignores installer links inside workspace node_modules without following them
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { isBuiltin } from "node:module";
import os from "node:os";
import path from "node:path";

import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import { objectAt, parseFixtureJson } from "#tests/support/fixture-json.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { resolveWorkspaceAnalysisScope } from "../../../src/features/analysis/domain/analysis-scope.js";
import { evaluateWorkspaceGraphResult } from "../../../src/features/architecture/domain/workspace-graph.js";
import { createResolverContext } from "../../../src/features/repository/application/resolver-context.js";
import { observeWorkspaceImports } from "../../../src/features/repository/composition/operations/workspace.js";
import { discoverWorkspaceInventory, workspaceInputFingerprint } from "../../../src/features/repository/composition/operations/workspace.js";
import { createWorkspaceResolver } from "../../../src/features/repository/composition/operations/workspace.js";
import { resolvePackageTarget } from "../../../src/features/repository/infrastructure/observation/package-target.js";

const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const write = (root: string, filename: string, value: unknown) => {
  fs.mkdirSync(path.dirname(path.join(root, filename)), { recursive: true });
  fs.writeFileSync(path.join(root, filename), typeof value === "string" ? value : JSON.stringify(value));
};
function fixture(manager = "npm") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-workspace-resolution-")); roots.push(root);
  const declarationConfig = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: [] }],
    packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/nested/contracts", name: "@shop/contracts", capabilities: ["node", "browser"] }], unmanaged: [] });
  declarationConfig.tooling.reviewedDynamicLoads ??= [];
  const config = Object.assign(declarationConfig, { model: resolveRepositoryModel(declarationConfig) });
  write(root, "package.json", { name: "root", private: true, type: "module", packageManager: `${manager}@1.0.0`, workspaces: ["services/*", "packages/**"] });
  if (manager === "pnpm") write(root, "pnpm-workspace.yaml", "packages:\n  - services/*\n  - packages/**\n");
  write(root, "services/api/package.json", { name: "@shop/api", version: "1.0.0", dependencies: { "@shop/contracts": manager === "pnpm" ? "workspace:*" : "*" } });
  write(root, "packages/nested/contracts/package.json", { name: "@shop/contracts", version: "1.0.0", type: "module", exports: {
    ".": { types: "./dist/index.d.ts", browser: "./dist/browser.js", node: { import: "./dist/index.js", require: "./dist/index.cjs" } },
    "./features/*": "./src/*.js", "./features/private/*": null,
  }, imports: { "#local": "./src/internal.js" } });
  write(root, "services/api/src/main.ts", "export {};\n");
  write(root, "packages/nested/contracts/src/index.ts", "export const value = 1;\n");
  write(root, "packages/nested/contracts/src/internal.js", "export const hidden = 1;\n");
  write(root, "packages/nested/contracts/src/order.js", "export const order = 1;\n");
  fs.mkdirSync(path.join(root, "node_modules/@shop"), { recursive: true });
  fs.symlinkSync(path.join(root, "packages/nested/contracts"), path.join(root, "node_modules/@shop/contracts"), "dir");
  const inventory = () => discoverWorkspaceInventory({ root, config });
  const resolver = (projects: NonNullable<Parameters<typeof createWorkspaceResolver>[0]>["projects"] = []) => createWorkspaceResolver({ root, config, inventory: inventory(), projects, resolverContext: createResolverContext() });
  return { root, config, inventory, resolver };
}

describe("MonoAtlas mirrored workspace outputs", () => {
  it("keeps artifact and source identities separate for package aliases and browser exports", () => {
    const { root } = fixture();
    const manifest = { name: "@monoatlas/analyzer", imports: { "#src/*": "./dist/*" },
      exports: { ".": { browser: { types: "./dist/browser.d.mts", default: "./dist/browser.mjs" }, default: "./dist/index.js" } } };
    const node = { id: "analyzer", workspaceId: "analyzer", root: "packages/analyzer", manifest, managed: true,
      manifestPath: "packages/analyzer/package.json", packagePolicy: null, owner: { kind: "package" as const, workspaceId: "analyzer", packageId: "analyzer" } };
    const resolve = (specifier: string, kind = "value") => createWorkspaceResolver({
      root, inventory: { root, nodes: [node], files: [], issues: [], excluded: [],
        apiVersion: "monoatlas.workspace-inventory/v1", manager: { name: "npm", declaration: null, lockfiles: [] } }, resolverContext: createResolverContext(),
    }).resolve({ path: "packages/analyzer/src/index.ts", specifier, host: "browser", kind });
    write(root, "packages/analyzer/src/browser.mts", "export {};");
    write(root, "packages/analyzer/src/browser.js", "export {};");
    write(root, "packages/analyzer/dist/browser.mjs", "export {};");
    expect(resolve("#src/browser.mjs")).toMatchObject({ status: "resolved", target: "packages/analyzer/dist/browser.mjs",
      sourceTarget: "packages/analyzer/src/browser.mts", toWorkspaceId: "analyzer" });
    expect(resolve(manifest.name, "type")).toMatchObject({ status: "missing-artifact", target: "packages/analyzer/dist/browser.d.mts",
      sourceTarget: "packages/analyzer/src/browser.mts" });
    write(root, "packages/analyzer/dist/browser.d.mts", "export {};");
    expect(resolve(manifest.name, "type")).toMatchObject({ status: "resolved", conditions: ["browser", "types"] });
    expect(resolve("#src/../other.js").status).toBe("unknown");
    const validator = "features/analysis/domain/run-validators";
    write(root, "packages/analyzer/src/" + validator + ".d.ts", "export declare function validateEvent(value: unknown): boolean;");
    expect(resolve("#src/" + validator + ".js").status).toBe("missing-artifact");
    write(root, "packages/analyzer/dist/" + validator + ".js", "export function validateEvent() { return true; }");
    expect(resolve("#src/" + validator + ".js")).toMatchObject({ status: "resolved",
      sourceTarget: "packages/analyzer/src/" + validator + ".d.ts", target: "packages/analyzer/dist/" + validator + ".js" });
    write(root, "packages/analyzer/src/browser.mjs", "export {};");
    expect(resolve(manifest.name)).toMatchObject({ status: "unknown", sourceTarget: null });
    fs.rmSync(path.join(root, "packages/analyzer/src/browser.mjs"));
    fs.rmSync(path.join(root, "packages/analyzer/src/browser.mts"));
    expect(resolve("#src/browser.mjs")).toMatchObject({ status: "unresolved", sourceTarget: null });
    fs.symlinkSync(path.join(root, "services/api/src/main.ts"), path.join(root, "packages/analyzer/src/browser.mts"));
    expect(resolve("#src/browser.mjs")).toMatchObject({ status: "unknown", sourceTarget: null });
  });
});

describe("workspace resolver filesystem memoization", () => {
  it("memoizes positive and negative file checks and installed manifests per resolver", () => {
    const { root, config, inventory } = fixture();
    write(root, "node_modules/tiny-lib/package.json", { name: "tiny-lib", version: "1.0.0", main: "index.js" });
    write(root, "node_modules/tiny-lib/index.js", "export const value = 1;\n");
    write(root, "services/api/src/second.ts", "export {};\n");
    const sourceInventory = inventory();
    const manifestPath = path.join(root, "node_modules/tiny-lib/package.json");
    const readFile = vi.spyOn(fs, "readFileSync");
    const observed: [string, boolean][] = [];
    const makeResolver = () => createWorkspaceResolver({ root, config, inventory: sourceInventory, projects: [],
      resolverContext: createResolverContext(), observeFile: (filename, exists) => observed.push([filename, exists]) });

    const resolver = makeResolver();
    for (const importer of ["services/api/src/main.ts", "packages/nested/contracts/src/index.ts"]) {
      expect(resolver.resolve({ path: importer, specifier: "tiny-lib" })).toMatchObject({ status: "resolved", installedManifest: manifestPath });
      expect(resolver.resolve({ path: importer, specifier: "missing-lib" })).toMatchObject({ status: "unresolved" });
    }
    expect(readFile.mock.calls.filter(([filename]) => filename === manifestPath)).toHaveLength(1);
    expect(observed.filter(([filename]) => filename === manifestPath)).toEqual([[manifestPath, true]]);
    expect(observed.filter(([filename]) => filename === path.join(root, "node_modules/missing-lib/package.json"))).toEqual([
      [path.join(root, "node_modules/missing-lib/package.json"), false],
    ]);

    makeResolver().resolve({ path: "services/api/src/main.ts", specifier: "tiny-lib" });
    expect(readFile.mock.calls.filter(([filename]) => filename === manifestPath)).toHaveLength(2);
  });
});

describe("workspace dependency closure", () => {
  it("follows excluded browser dependencies, but excludes erased imports from runtime reachability", () => {
    const { root, config, inventory } = fixture();
    const entry = "services/api/src/main.ts";
    const generated = "services/api/src/generated/first.ts";
    write(root, entry, 'import "./generated/first.js";');
    const observe = (source: string, bothHosts = false) => {
      write(root, generated, source);
      const observed = inventory();
      observed.files = observed.files.filter((file) => file.path !== generated);
      const entryFile = observed.files.find((file) => file.path === entry)!;
      entryFile.host = "browser";
      entryFile.hosts = bothHosts ? ["node", "browser"] : ["browser"];
      const graph = observeWorkspaceImports({ root, config, inventory: observed, projects: [], resolverContext: createResolverContext() });
      graph.packageContractFacts.browserRoots = [{ path: entry, workspaceId: "api", owner: entryFile.owner, host: "browser" }];
      return graph;
    };
    const erased = observe('import type { Stats } from "node:fs"; export type Result = Stats;');
    expect(evaluateWorkspaceGraphResult(erased).findings.filter((item) => item.ruleId === "BOUNDARY-045")).toEqual([]);
    const runtime = observe('import { readFile } from "node:fs"; export { readFile };', true);
    expect(runtime.edges.filter((edge) => edge.path === generated && edge.specifier === "node:fs").map((edge) => edge.host).sort()).toEqual(["browser", "node"]);
    expect(runtime.edges).toContainEqual(expect.objectContaining({ path: generated, specifier: "node:fs", observationOnly: true }));
    expect(evaluateWorkspaceGraphResult(runtime).findings).toContainEqual(expect.objectContaining({ ruleId: "BOUNDARY-045", path: generated, chain: expect.any(Array) }));
  });

  it("keeps dependency requirements without reporting file boundaries for observation-only edges", () => {
    const path = "apps/a/src/generated.ts";
    const graph = {
      nodes: [
        { id: "a", root: "apps/a", managed: true, owner: { kind: "application", applicationId: "a" }, manifest: {} },
        { id: "b", root: "apps/b", managed: true, owner: { kind: "application", applicationId: "b" }, manifest: { name: "other" } },
      ],
      edges: [{ path, specifier: "other", status: "resolved", fromWorkspaceId: "a", toWorkspaceId: "b",
        fromOwner: { applicationId: "a" }, toOwner: { applicationId: "b" }, packageName: "other", observationOnly: true }],
    };
    const findings = evaluateWorkspaceGraphResult(graph).findings;
    expect(findings).toContainEqual(expect.objectContaining({ ruleId: "DEPS-003", path }));
    expect(findings.some((item) => item.ruleId === "BOUNDARY-043")).toBe(false);
    graph.edges[0].observationOnly = false;
    expect(evaluateWorkspaceGraphResult(graph).findings).toContainEqual(expect.objectContaining({ ruleId: "BOUNDARY-043", path }));
  });

  it("retains installed dependency edges without scanning installed source", () => {
    const { root, config, inventory } = fixture();
    const entry = "services/api/src/main.ts";
    write(root, "services/api/package.json", { name: "@shop/api", type: "module", dependencies: { "tiny-lib": "*" } });
    write(root, entry, ['import "tiny-lib";', 'import "./node_modules/local.js";',
      'import "./.git/internal.js";', 'import "./.codegraph/internal.js";', 'import "./.monoatlas/.cache/internal.js";'].join("\n"));
    for (const file of ["services/api/src/node_modules/local.js", "services/api/src/.git/internal.js",
      "services/api/src/.codegraph/internal.js", "services/api/src/.monoatlas/.cache/internal.js"]) {
      write(root, file, 'import "not-a-repository-dependency";');
    }
    write(root, "node_modules/tiny-lib/package.json", { name: "tiny-lib", version: "1.0.0", type: "module", main: "index.js" });
    write(root, "node_modules/tiny-lib/index.js", 'import "not-a-repository-dependency";');
    const graph = observeWorkspaceImports({ root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    expect(graph.edges).toContainEqual(expect.objectContaining({ path: entry, specifier: "tiny-lib", status: "resolved", installedManifest: expect.any(String) }));
    expect(graph.edges.filter((edge) => edge.path === entry)).toHaveLength(5);
    expect(graph.edges.some((edge) => edge.path.includes("node_modules/") || edge.path.includes("/.git/") ||
      edge.path.includes("/.codegraph/") || edge.path.includes("/.monoatlas/.cache/"))).toBe(false);
    expect(graph.prerequisites.some((item) => item.field?.includes("node_modules/"))).toBe(false);
    expect(evaluateWorkspaceGraphResult(graph).findings.some((item) => item.path.includes("node_modules/"))).toBe(false);
  });

  it("observes transitive imports of excluded resolved targets without adding them to inventory", () => {
    const { root, config, inventory } = fixture();
    write(root, "services/api/src/main.ts", 'import "./generated/first.js";');
    write(root, "services/api/src/generated/first.ts", 'import "./second.js";');
    write(root, "services/api/src/generated/second.ts", 'import "./first.js"; import "node:fs";');
    const observed = inventory();
    observed.files = observed.files.filter((file) => !file.path.includes("/generated/"));
    const graph = observeWorkspaceImports({ root, config, inventory: observed, projects: [], resolverContext: createResolverContext() });
    expect(observed.files.some((file) => file.path.includes("/generated/"))).toBe(false);
    expect(graph.edges.filter((edge) => edge.path.includes("/generated/")).map((edge) => edge.specifier))
      .toEqual(["./second.js", "./first.js", "node:fs"]);
  });
});

describe("workspace import symbol facts", () => {
  it("retains named import and re-export names while marking opaque module access", () => {
    const { root, config, inventory } = fixture();
    const source = "services/api/src/main.ts";
    write(root, source, [
      'import Cart, { add as addCart, type Cart as CartType } from "@shop/contracts";',
      'export { add as addCart } from "@shop/contracts";',
      'import * as catalog from "@shop/contracts";',
      'import "@shop/contracts";',
      'const loaded = import("@shop/contracts");',
      'type Order = import("@shop/contracts").Models.Order;',
    ].join("\n"));

    const edges = observeWorkspaceImports({ root, config, inventory: inventory(), projects: [],
      resolverContext: createResolverContext() }).edges.filter((edge) => edge.path === source);

    expect(edges.map(({ importedNames }) => importedNames)).toEqual([
      ["default", "add", "Cart"],
      ["add"],
      null,
      null,
      null,
      ["Models"],
    ]);
  });
});

type Suite = NonNullable<ReturnType<typeof fixture>["config"]["testingSystem"]>["suites"][number];
function testingSuite(id: string, owner: Suite["owner"], include: string): Suite {
  return { id, owner, kind: "unit", runner: "vitest", runnerVersion: "5.1.2", bridgeVersion: null,
    cwd: ".", config: null, command: null, retryPolicy: { retries: 0 }, requiredCapabilities: ["inventory"],
    files: { include: [include], exclude: [] as string[] }, timeoutMs: 30000, environment: "node", participants: [],
    variants: [{ id: "default", required: true, project: null, platform: "any", shards: ["all"] }], prerequisites: [],
    coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] } };
}

describe("R2 workspace discovery", () => {
  it("rules out an unresolved external package using the workspace resolver's package evidence", () => {
    const { root, config, inventory } = fixture();
    const source = "services/api/src/main.ts";
    write(root, source, 'import "external-library";\n');
    const result = resolverResult();

    function resolverResult() {
      const observedInventory = inventory();
      const edges = observeWorkspaceImports({ root, config, inventory: observedInventory, projects: [],
        resolverContext: createResolverContext() }).edges;
      return { observedInventory, edges };
    }
    const edge = result.edges[0];
    expect(edge).toMatchObject({ path: source, specifier: "external-library", packageName: "external-library", status: "unresolved" });
    expect(edge.toWorkspaceId).toBeUndefined();
    const scope = resolveWorkspaceAnalysisScope({ request: { mode: "affected", paths: ["packages/nested/contracts/src/index.ts"] },
      inventory: result.observedInventory, graph: { nodes: result.observedInventory.nodes, edges: result.edges,
        unknown: [edge], prerequisites: [{ code: edge.status, field: edge.path, specifier: edge.specifier }], errors: [], manifests: [] } });

    expect(scope.full).toBe(false);
    expect(scope.ruledOutFacts).toContainEqual(expect.objectContaining({
      path: source, workspaceId: "api", specifier: "external-library", conclusion: "external-package",
    }));
  });

  it("keeps a configured legacy test root out of production dependency checks", () => {
    const { root, config, inventory } = fixture();
    config.tooling.testing.roots = [{ path: "services/api/e2e", ownership: "external" }];
    write(root, "services/api/e2e/duel.e2e.ts", "export {};\n");
    write(root, "services/api/e2e/network.ts", "export {};\n");
    const files = inventory().files;
    expect(files.filter(({ testOnly }) => testOnly).map(({ path: filename }) => filename)).toEqual([
      "services/api/e2e/duel.e2e.ts", "services/api/e2e/network.ts",
    ]);
    expect(files.find(({ path: filename }) => filename === "services/api/src/main.ts")!.testOnly).toBe(false);
  });

  it("ignores installer links inside workspace node_modules without following them", () => {
    const { root, inventory } = fixture();
    const installed = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-installed-link-")); roots.push(installed);
    write(installed, "package.json", { name: "installed-link-target" });
    write(installed, "src/should-not-be-observed.ts", "export {};");
    fs.symlinkSync(installed, path.join(root, "services/api/node_modules"), "dir");
    const result = inventory();
    expect(result.issues.filter(({ code }) => code === "source-symlink")).toEqual([]);
    expect(result.files.some(({ path: filename }) => filename.includes("node_modules"))).toBe(false);
  });

  it("uses declared testing roles instead of a generic tests path segment for testOnly", () => {
    const { root, config } = fixture();
    write(root, "packages/nested/contracts/src/domain/rules/registry/tests/index.ts", "export const productionRule = true;\n");
    write(root, "packages/nested/contracts/tests/support/test-helper.ts", "export const helper = true;\n");
    write(root, "packages/nested/contracts/tests/src/contract.unit.test.js", "import { test } from 'vitest'; test('contract', () => {});\n");
    config.testingSystem = {
      apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [
        { owner: "application:api", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
        { owner: "package:contracts", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
        { owner: "repository", sourceRoots: ["scripts"], testRoot: "tests", management: "managed", reason: null },
      ],
      suites: [
        testingSuite("api-unit", "application:api", "services/api/tests/**/*.unit.test.js"),
        testingSuite("contracts-unit", "package:contracts", "packages/nested/contracts/tests/**/*.unit.test.js"),
        testingSuite("repository-unit", "repository", "tests/**/*.unit.test.js"),
      ],
      gates: [], requirements: [], quarantine: [], deviations: [],
    };
    const files = discoverWorkspaceInventory({ root, config }).files;
    const byPath = (filename: string) => files.find((file) => file.path === filename);
    expect(byPath("packages/nested/contracts/src/domain/rules/registry/tests/index.ts")).toMatchObject({
      owner: { kind: "package", packageId: "contracts" }, testOnly: false,
    });
    expect(byPath("packages/nested/contracts/tests/support/test-helper.ts")).toMatchObject({ testOnly: true });
    expect(byPath("packages/nested/contracts/tests/src/contract.unit.test.js")).toMatchObject({ testOnly: true });
  });

  it("treats non-executable files under the declared E2E root as test support for dependency ownership", () => {
    const { root, config, inventory } = fixture();
    write(root, "packages/nested/contracts/package.json", {
      name: "@shop/contracts", version: "1.0.0", type: "module",
      exports: { "./features/*": "./src/*.js" },
      devDependencies: { "@playwright/test": "^1.64.1" },
    });
    write(root, "packages/nested/contracts/tests/e2e/helpers.ts", 'import { expect } from "@playwright/test"; export const check = expect;\n');
    write(root, "packages/nested/contracts/tests/e2e/journey.e2e.test.ts", 'import { test } from "@playwright/test"; import { check } from "./helpers.js"; test("journey", () => { void check; });\n');
    write(root, "packages/nested/contracts/src/runtime.ts", 'import { expect } from "@playwright/test"; void expect;\n');
    write(root, "node_modules/@playwright/test/package.json", { name: "@playwright/test", version: "1.64.1", main: "index.js" });
    write(root, "node_modules/@playwright/test/index.js", "exports.expect = () => {}; exports.test = () => {};\n");
    config.testingSystem = {
      apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [
        { owner: "application:api", sourceRoots: [], testRoot: "tests", management: "unmanaged", reason: "This fixture exercises package-owned E2E dependency classification only." },
        { owner: "package:contracts", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
      ],
      suites: [{ ...testingSuite("contracts-e2e", "package:contracts", "packages/nested/contracts/tests/e2e/**/*.e2e.test.ts"),
        kind: "e2e", runner: "playwright", runnerVersion: "1.64.1", environment: "browser" }],
      gates: [], requirements: [], quarantine: [], deviations: [],
    };

    const observedInventory = inventory();
    expect(observedInventory.files.find(({ path: file }) => file === "packages/nested/contracts/tests/e2e/helpers.ts"))
      .toMatchObject({ testOnly: true });
    const graph = observeWorkspaceImports({ root, config, inventory: observedInventory, projects: [], resolverContext: createResolverContext() });
    expect(graph.edges.find(({ path: file, packageName }) => file === "packages/nested/contracts/tests/e2e/helpers.ts" && packageName === "@playwright/test"))
      .toMatchObject({ status: "resolved", testOnly: true });
    expect(evaluateWorkspaceGraphResult(graph).findings.map(({ ruleId, path }) => ({ ruleId, path })))
      .toEqual([
        { ruleId: "DEPS-015", path: "packages/nested/contracts/src/runtime.ts" },
        { ruleId: "DEPS-015", path: "packages/nested/contracts/src/runtime.ts" },
      ]);
  });

  it("rejects executor paths that escape the declared repository", () => {
    const config = repositoryModelConfig();
    config.tooling.reviewedDynamicLoads ??= [];
    config.tooling.typescript.projects = ["../outside/tsconfig.json"];
    config.tooling.tools.knip.directory = "/outside";
    expect(() => resolveRepositoryModel(config)).toThrow(/Executor inputs must be normalized paths inside this repository/);
  });
  it.each(["npm", "pnpm"])("discovers %s scoped nested workspace once and permits installer symlinks", (manager) => {
    const { inventory } = fixture(manager);
    const observed = inventory();
    expect(observed.issues).toEqual([]);
    expect(observed.nodes.map((node) => node.id)).toEqual(["$root", "api", "contracts"]);
    expect(observed.files.find((file) => file.path.endsWith("main.ts"))).toMatchObject({ workspaceId: "api", host: "node" });
    expect(observed.manager.name).toBe(manager);
  });
  it("rejects duplicate installed identities, nested manifests and conflicting lockfiles", () => {
    const { root, inventory } = fixture();
    write(root, "services/api/package.json", { name: "@shop/contracts" });
    write(root, "services/api/src/nested/package.json", { name: "hidden" });
    write(root, "pnpm-lock.yaml", "lockfileVersion: 9.0");
    expect(inventory().issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(["manager-conflict", "nested-manifest", "duplicate-package-name"]));
  });
  it("rejects wrong workspace/link declarations and unsupported PnP without guessing", () => {
    const { root, inventory } = fixture();
    write(root, "services/api/package.json", { name: "api", dependencies: { missing: "workspace:*", "@shop/contracts": "file:../../elsewhere" } });
    write(root, ".pnp.cjs", "module.exports = {};\n");
    expect(inventory().issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(["workspace-dependency", "workspace-link", "unsupported-manager"]));
  });
  it.each(["tgz", "tar.gz"]) ("treats an installed file: .%s package archive as external", (suffix) => {
    const { root, inventory, resolver } = fixture();
    const archiveRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas tarball-ąż-")); roots.push(archiveRoot);
    const archive = path.join(archiveRoot, `monoatlas-analyzer-2.0.0.${suffix}`);
    // Inventory recognizes the package-manager artifact by path and file type; it never parses archive contents.
    fs.writeFileSync(archive, "not parsed as source or ownership data");
    write(root, "services/api/package.json", { name: "@shop/api", version: "1.0.0",
      dependencies: { "@monoatlas/analyzer": `file:${archive}` } });
    write(root, "node_modules/@monoatlas/analyzer/package.json", { name: "@monoatlas/analyzer", version: "2.0.0",
      exports: { ".": "./index.js", "./private/*": null } });
    write(root, "node_modules/@monoatlas/analyzer/index.js", "export {};\n");

    expect(inventory().issues).toEqual([]);
    expect(resolver().resolve({ path: "services/api/src/main.ts", specifier: "@monoatlas/analyzer" }))
      .toMatchObject({ status: "resolved", packageName: "@monoatlas/analyzer", toWorkspaceId: null, installedVersion: "2.0.0" });
    expect(resolver().resolve({ path: "services/api/src/main.ts", specifier: "@monoatlas/analyzer/private/internal" }))
      .toMatchObject({ status: "blocked", public: false });
  });
  it("fails closed for a missing local tarball and a missing installed tarball package", () => {
    const { root, inventory, resolver } = fixture();
    const archive = path.join(os.tmpdir(), "monoatlas-missing-local-package-2.0.0.tgz");
    write(root, "services/api/package.json", { name: "@shop/api", version: "1.0.0",
      dependencies: { "@monoatlas/analyzer": `file:${archive}` } });
    expect(inventory().issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: "dependency-tarball" })]));

    const archiveRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas tarball-")); roots.push(archiveRoot);
    const presentArchive = path.join(archiveRoot, "monoatlas-analyzer-2.0.0.tgz");
    fs.writeFileSync(presentArchive, "opaque tarball bytes");
    write(root, "services/api/package.json", { name: "@shop/api", version: "1.0.0",
      dependencies: { "@monoatlas/analyzer": `file:${presentArchive}` } });
    expect(inventory().issues).toEqual([]);
    expect(resolver().resolve({ path: "services/api/src/main.ts", specifier: "@monoatlas/analyzer" }))
      .toMatchObject({ status: "unresolved", reason: expect.stringContaining("not installed") });
  });
  it("does not treat unsupported file archive suffixes as package tarballs", () => {
    const { root, inventory } = fixture();
    const archiveRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas unsupported-archive-")); roots.push(archiveRoot);
    const archive = path.join(archiveRoot, "monoatlas-analyzer-2.0.0.tar");
    fs.writeFileSync(archive, "opaque archive bytes");
    write(root, "services/api/package.json", { name: "@shop/api", version: "1.0.0",
      dependencies: { "@monoatlas/analyzer": `file:${archive}` } });
    expect(inventory().issues).toEqual(expect.arrayContaining([expect.objectContaining({
      code: "workspace-link",
      field: "services/api/package.json#dependencies.@monoatlas/analyzer",
    })]));
  });
  it.each(["file", "link"]) ("continues to reject %s: directories outside the repository as workspace ownership links", (protocol) => {
    const { root, inventory } = fixture();
    const externalDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-external-workspace-")); roots.push(externalDirectory);
    write(root, "services/api/package.json", { name: "@shop/api", version: "1.0.0",
      dependencies: { "@shop/contracts": `${protocol}:${externalDirectory}` } });
    expect(inventory().issues).toEqual(expect.arrayContaining([expect.objectContaining({
      code: "workspace-link",
      field: "services/api/package.json#dependencies.@shop/contracts",
    })]));
  });
  it("checks installed tarball package name and semantic version", () => {
    const { root, inventory, resolver } = fixture();
    const archiveRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas tarball-")); roots.push(archiveRoot);
    const archive = path.join(archiveRoot, "monoatlas-analyzer-2.0.0.tgz");
    fs.writeFileSync(archive, "opaque tarball bytes");
    write(root, "services/api/package.json", { name: "@shop/api", version: "1.0.0",
      dependencies: { "@monoatlas/analyzer": `file:${archive}` } });
    write(root, "node_modules/@monoatlas/analyzer/package.json", { name: "@wrong/analyzer", version: "not-semver",
      exports: { ".": "./index.js" } });
    write(root, "node_modules/@monoatlas/analyzer/index.js", "export {};\n");
    expect(inventory().issues).toEqual([]);
    expect(resolver().resolve({ path: "services/api/src/main.ts", specifier: "@monoatlas/analyzer" }))
      .toMatchObject({ status: "unresolved", reason: expect.stringContaining("identity") });

    write(root, "node_modules/@monoatlas/analyzer/package.json", { name: "@monoatlas/analyzer", version: "not-semver",
      exports: { ".": "./index.js" } });
    expect(resolver().resolve({ path: "services/api/src/main.ts", specifier: "@monoatlas/analyzer" }))
      .toMatchObject({ status: "unresolved", reason: expect.stringContaining("invalid or missing version") });
  });
  it("does not let an external tarball replace a declared workspace owner", () => {
    const { root, inventory, resolver } = fixture();
    const archiveRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas tarball-")); roots.push(archiveRoot);
    const archive = path.join(archiveRoot, "shop-contracts-1.0.0.tgz");
    fs.writeFileSync(archive, "opaque tarball bytes");
    write(root, "services/api/package.json", { name: "@shop/api", version: "1.0.0",
      dependencies: { "@shop/contracts": `file:${archive}` } });
    fs.rmSync(path.join(root, "node_modules/@shop/contracts"), { recursive: true, force: true });
    write(root, "node_modules/@shop/contracts/package.json", { name: "@shop/contracts", version: "1.0.0",
      exports: { ".": "./index.js", "./private/*": null } });
    write(root, "node_modules/@shop/contracts/index.js", "export {};\n");
    expect(inventory().issues).toEqual([]);
    expect(resolver().resolve({ path: "services/api/src/main.ts", specifier: "@shop/contracts/private/order" }))
      .toMatchObject({ status: "unresolved", toWorkspaceId: "contracts", reason: expect.stringContaining("Workspace link is missing") });
  });
  it("detects source symlinks and fingerprints additions, edits and deletions", () => {
    const { root, inventory } = fixture();
    const before = workspaceInputFingerprint(root);
    write(root, "services/api/src/new.ts", "export {};\n");
    expect(workspaceInputFingerprint(root)).not.toBe(before);
    fs.unlinkSync(path.join(root, "services/api/src/new.ts"));
    expect(workspaceInputFingerprint(root)).toBe(before);
    fs.symlinkSync(path.join(root, "packages/nested/contracts/src"), path.join(root, "services/api/src/link"), "dir");
    expect(fs.lstatSync(path.join(root, "services/api/src/link")).isSymbolicLink()).toBe(true);
    const observed = inventory();
    expect(observed.issues).toEqual([expect.objectContaining({ field: "services/api/src/link", code: "source-symlink" })]);
    expect(observed.files.some(({ path: file }) => file.startsWith("services/api/src/link/"))).toBe(false);
  });
});

describe("R2 conditional package targets", () => {
  it("preserves key order, nested conditions, wildcard specificity and blocked subpaths", () => {
    expect(resolvePackageTarget({ browser: "./browser.js", node: { import: "./node.js", require: "./node.cjs" }, default: "./default.js" }, ".", ["node", "require"]))
      .toMatchObject({ status: "resolved", target: "./node.cjs", conditions: ["node", "require"] });
    expect(resolvePackageTarget({ "./*": "./src/*.js", "./private/*": null }, "./private/secret", ["node"]).status).toBe("blocked");
    expect(resolvePackageTarget({ "./features/*": "./src/*/index.js" }, "./features/nested/order", ["node"]).target).toBe("./src/nested/order/index.js");
  });
  it("reports custom conditions, fallback arrays and escaping targets as unknown", () => {
    expect(resolvePackageTarget({ custom: "./special.js", default: "./normal.js" }, ".", ["node"]))
      .toMatchObject({ status: "resolved", target: "./normal.js" });
    expect(resolvePackageTarget({ custom: "./special.js", default: "./normal.js" }, ".", ["custom", "node"]).status).toBe("unknown");
    expect(resolvePackageTarget(["./a.js", "./b.js"], ".", ["node"]).status).toBe("unknown");
    expect(resolvePackageTarget("./../private.js", ".", ["node"]).status).toBe("unknown");
  });
  it("skips recognized inactive React server/native conditions for the selected client host", () => {
    expect(resolvePackageTarget({ "react-server": "./server.js", default: "./index.js" }, ".", ["browser", "import"]))
      .toMatchObject({ status: "resolved", target: "./index.js" });
    expect(resolvePackageTarget({ "react-native": "./native.js", import: { types: "./index.d.mts", default: "./index.mjs" } }, ".", ["browser", "import"]))
      .toMatchObject({ status: "resolved", target: "./index.mjs" });
  });
});

describe("R2 shared workspace resolver", () => {
  const edge = { path: "services/api/src/main.ts", specifier: "@shop/contracts", host: "node" };
  it("separates host conditions, type targets, emitted prerequisites and source mapping", () => {
    const { root, resolver } = fixture();
    const project = { path: "packages/nested/contracts/tsconfig.json", workspaceId: "contracts", options: {
      rootDir: path.join(root, "packages/nested/contracts/src"), outDir: path.join(root, "packages/nested/contracts/dist"),
    }, fileNames: [path.join(root, "packages/nested/contracts/src/index.ts")] };
    expect(resolver([project]).resolve(edge)).toMatchObject({ status: "missing-artifact", sourceTarget: "packages/nested/contracts/src/index.ts", public: true, conditions: ["node", "import"] });
    write(root, "packages/nested/contracts/dist/index.js", "export const value = 1;\n");
    write(root, "packages/nested/contracts/dist/index.cjs", "exports.value = 1;\n");
    write(root, "packages/nested/contracts/dist/browser.js", "export const value = 1;\n");
    write(root, "packages/nested/contracts/dist/index.d.ts", "export declare const value: number;\n");
    expect(resolver([project]).resolve(edge)).toMatchObject({ status: "resolved", sourceTarget: "packages/nested/contracts/src/index.ts" });
    expect(resolver().resolve({ ...edge, form: "require" }).target).toMatch(/index\.cjs$/);
    expect(resolver().resolve({ ...edge, host: "browser" }).target).toMatch(/browser\.js$/);
    expect(resolver().resolve({ ...edge, kind: "type" }).target).toMatch(/index\.d\.ts$/);
  });
  it("handles wildcard, private null, imports # and self reference", () => {
    const { resolver } = fixture();
    const { resolve } = resolver();
    expect(resolve({ ...edge, specifier: "@shop/contracts/features/order" })).toMatchObject({ status: "resolved", public: true });
    expect(resolve({ ...edge, specifier: "@shop/contracts/features/private/order" })).toMatchObject({ status: "blocked", public: false });
    expect(resolve({ ...edge, path: "packages/nested/contracts/src/index.ts", specifier: "#local" })).toMatchObject({ status: "resolved", via: "package-import" });
    expect(resolve({ ...edge, path: "packages/nested/contracts/src/index.ts", specifier: "@shop/contracts/features/order" }).status).toBe("resolved");
  });
  it("retains ownership and privacy through TS paths and relative imports", () => {
    const { root, resolver } = fixture();
    const project = { path: "services/api/tsconfig.json", absolutePath: path.join(root, "services/api/tsconfig.json"), workspaceId: "api", fileNames: [path.join(root, edge.path)],
      options: { baseUrl: root, paths: { "@private/*": ["packages/nested/contracts/src/*"] } } };
    expect(resolver([project]).resolve({ ...edge, specifier: "@private/internal" })).toMatchObject({ status: "resolved", toWorkspaceId: "contracts", public: false, via: "ts-paths" });
    expect(resolver().resolve({ ...edge, specifier: "../../../packages/nested/contracts/src/internal.js" })).toMatchObject({ status: "resolved", public: false });
  });
  it("resolves same-workspace source peers for explicit no-emit TypeScript bundler projects", () => {
    const { root, resolver } = fixture("pnpm");
    const peer = "services/api/src/operation.ts";
    write(root, peer, "export const operation = 1;\n");
    const importer = { ...edge, specifier: "./operation.js" };
    const project = { path: "services/api/tsconfig.json", workspaceId: "api",
      fileNames: [path.join(root, edge.path), path.join(root, peer)],
      options: { moduleResolution: ts.ModuleResolutionKind.Bundler, noEmit: true } };

    expect(resolver([project]).resolve(importer)).toMatchObject({
      status: "resolved", target: peer, sourceTarget: peer, sourceMode: "typescript-bundler", via: "relative",
    });
    expect(resolver([{ ...project, fileNames: [path.join(root, edge.path)] }]).resolve(importer).status).toBe("unknown");
    expect(resolver([{ ...project, options: { ...project.options, moduleResolution: ts.ModuleResolutionKind.NodeNext } }])
      .resolve(importer).status).toBe("unknown");
    expect(resolver([project, { ...project, path: "services/api/tsconfig.build.json", options: {
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      rootDir: path.join(root, "services/api/src"), outDir: path.join(root, "services/api/dist"),
    } }]).resolve(importer)).toMatchObject({ status: "missing-artifact", target: "services/api/dist/operation.js" });

    const privatePeer = "packages/nested/contracts/src/private-operation.ts";
    write(root, privatePeer, "export const operation = 1;\n");
    const privateProject = { ...project, path: "packages/nested/contracts/tsconfig.json", workspaceId: "contracts",
      fileNames: [path.join(root, privatePeer)] };
    expect(resolver([project, privateProject]).resolve({ ...importer,
      specifier: "../../../packages/nested/contracts/src/private-operation.js",
    })).toMatchObject({ status: "unknown", public: false, toWorkspaceId: "contracts" });
  });
  it("resolves TypeScript helpers across workspaces for selected TypeScript test files", () => {
    const { root, config, inventory } = fixture();
    const importer = "services/api/tests/e2e/consumer.e2e.test.ts";
    const helper = "packages/nested/contracts/tests/support/helper.ts";
    const specifier = "../../../../packages/nested/contracts/tests/support/helper.js";
    write(root, importer, `import { test, expect } from "@playwright/test";\nimport { fixture } from "${specifier}";\ntest("consumer", () => { expect(fixture).toBe(1); });\n`);
    write(root, helper, "export const fixture = 1;\n");
    const suite: Suite = { ...testingSuite("api-e2e", "application:api", importer), kind: "e2e", runner: "playwright",
      runnerVersion: "1.64.1", config: "playwright.config.ts", environment: "browser" };
    config.testingSystem = {
      apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [
        { owner: "application:api", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
        { owner: "package:contracts", sourceRoots: ["src"], testRoot: "tests", management: "no-executable", reason: "Test helpers only." },
      ],
      suites: [suite], gates: [], requirements: [], quarantine: [], deviations: [],
    };

    const selectedTestInventory = inventory();
    expect(selectedTestInventory.files.find(({ path: filename }) => filename === importer)).toMatchObject({
      testOnly: true, executesTypeScript: true,
    });
    const selectedResolver = createWorkspaceResolver({ root, config, inventory: selectedTestInventory, projects: [],
      resolverContext: createResolverContext() });
    expect(selectedResolver.resolve({ path: importer, specifier, host: "node", testOnly: true })).toMatchObject({
      status: "resolved", target: helper, sourceTarget: helper, sourceMode: "typescript-test-runner",
      toWorkspaceId: "contracts", public: false,
    });
    expect(selectedResolver.resolve({ path: importer, specifier, host: "node" })).toMatchObject({
      status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping"),
    });

    suite.files.exclude.push(importer);
    const unselectedTestInventory = inventory();
    const unselectedResolver = createWorkspaceResolver({ root, config, inventory: unselectedTestInventory, projects: [],
      resolverContext: createResolverContext() });
    expect(unselectedResolver.resolve({ path: importer, specifier, host: "node", testOnly: true })).toMatchObject({
      status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping"),
    });
    expect(selectedResolver.resolve({ path: "services/api/src/main.ts", specifier: specifier.slice(3), host: "node", testOnly: true })).toMatchObject({
      status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping"),
    });
  });
  it("uses the Playwright loader through declared test helpers and retains Node evidence when they are shared", () => {
    const { root, config, inventory } = fixture();
    const test = "services/api/tests/e2e/consumer.e2e.test.ts";
    const helper = "services/api/tests/support/helper.ts";
    const target = "packages/nested/contracts/tests/support/target.ts";
    const intermediate = "services/api/tests/support/intermediate.ts";
    const targetImport = "../../../../packages/nested/contracts/tests/support/target.js";
    const artifact = "packages/nested/contracts/dist/support/target.js";
    const production = "services/api/src/main.ts";
    write(root, test, 'import { test } from "@playwright/test"; import { value } from "../support/helper.js"; test("consumer", () => { void value; });\n');
    write(root, helper, 'export { value } from "./intermediate.js";\n');
    write(root, intermediate, `export { value } from "${targetImport}";\n`);
    write(root, target, "export const value = 1;\n");
    const suite: Suite = { ...testingSuite("api-e2e", "application:api", test), kind: "e2e", runner: "playwright",
      runnerVersion: "1.64.1", config: "playwright.config.ts", environment: "browser" };
    config.testingSystem = {
      apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [
        { owner: "application:api", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
        { owner: "package:contracts", sourceRoots: ["src"], testRoot: "tests", management: "no-executable", reason: "Test helpers only." },
      ],
      suites: [suite], gates: [], requirements: [], quarantine: [], deviations: [],
    };
    const observe = (edges?: ReturnType<typeof observeWorkspaceImports>["edges"]) => {
      const observed = inventory();
      const previous = edges && {
        edges: new Map([[helper, edges.filter((edge) => edge.path === helper)], [intermediate, edges.filter((edge) => edge.path === intermediate)]]),
        features: new Map(),
      };
      const graph = observeWorkspaceImports({ root, config, inventory: observed, projects: [{
        path: "packages/nested/contracts/tsconfig.json", workspaceId: "contracts",
        fileNames: [path.join(root, target)],
        options: {
          rootDir: path.join(root, "packages/nested/contracts/tests"),
          outDir: path.join(root, "packages/nested/contracts/dist"),
        },
      }], resolverContext: createResolverContext(), previous });
      return { observed, graph };
    };
    const baseline = observe();
    expect(baseline.observed.files.find(({ path: filename }) => filename === helper)).toMatchObject({ testOnly: true });
    expect(baseline.graph.edges).toContainEqual(expect.objectContaining({ path: test, specifier: "../support/helper.js", host: "node",
      status: "resolved", sourceTarget: helper, sourceMode: "typescript-test-runner" }));
    expect(baseline.graph.edges).toContainEqual(expect.objectContaining({ path: intermediate, specifier: targetImport, host: "node",
      status: "resolved", target, sourceTarget: target, sourceMode: "typescript-test-runner", toWorkspaceId: "contracts" }));
    expect(baseline.graph.prerequisites).not.toContainEqual(expect.objectContaining({ field: intermediate, specifier: targetImport }));

    write(root, production, 'import "../tests/support/helper.js";\n');
    const shared = observe(baseline.graph.edges);
    expect(shared.graph.edges).toContainEqual(expect.objectContaining({ path: production, specifier: "../tests/support/helper.js",
      host: "node", status: "unknown", sourceTarget: helper }));
    expect(shared.graph.edges).toContainEqual(expect.objectContaining({ path: intermediate, specifier: targetImport, host: "node",
      status: "missing-artifact", target: artifact, sourceTarget: target }));
    expect(shared.graph.prerequisites).toContainEqual(expect.objectContaining({ code: "missing-artifact", field: intermediate, specifier: targetImport }));
  });
  it("resolves test-runner .js imports to TypeScript sources when the workspace runs tests through tsx", () => {
    const { root, resolver } = fixture();
    const manifest = parseFixtureJson(fs.readFileSync(path.join(root, "services/api/package.json"), "utf8"));
    manifest.scripts = { test: "node --env-file-if-exists=.env --conditions=execbook-source --import tsx --test tests/*.test.ts" };
    write(root, "services/api/package.json", manifest);
    write(root, "services/api/tests/consumer.test.ts", 'import { fixture } from "./fixture.js";\n');
    write(root, "services/api/tests/fixture.ts", "export const fixture = 1;\n");
    const importer = { path: "services/api/tests/consumer.test.ts", specifier: "./fixture.js", host: "node" };

    expect(resolver().resolve({ ...importer, testOnly: true })).toMatchObject({
      status: "resolved", target: "services/api/tests/fixture.ts", sourceTarget: "services/api/tests/fixture.ts",
    });
    expect(resolver().resolve(importer)).toMatchObject({
      status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping"),
    });
  });
  it("does not assume plain node --test resolves TypeScript source peers", () => {
    const { root, resolver } = fixture();
    const manifest = parseFixtureJson(fs.readFileSync(path.join(root, "services/api/package.json"), "utf8"));
    manifest.scripts = { test: "node --test" };
    write(root, "services/api/package.json", manifest);
    write(root, "services/api/tests/consumer.test.ts", 'import { fixture } from "./fixture.js";\n');
    write(root, "services/api/tests/fixture.ts", "export const fixture = 1;\n");

    expect(resolver().resolve({ path: "services/api/tests/consumer.test.ts", specifier: "./fixture.js", host: "node", testOnly: true }))
      .toMatchObject({ status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping") });
  });
  it.each([false, true])("isolates test-loader and production resolutions in one cache (test first=%s)", (testFirst) => {
    const { root, resolver } = fixture();
    const manifest = parseFixtureJson(fs.readFileSync(path.join(root, "services/api/package.json"), "utf8"));
    manifest.scripts = { test: "node --import tsx --test tests/*.test.ts" };
    write(root, "services/api/package.json", manifest);
    write(root, "services/api/tests/consumer.test.ts", 'import { value } from "./fixture.js";\n');
    write(root, "services/api/tests/fixture.ts", "export const value = 1;\n");
    const shared = resolver();
    const edge = { path: "services/api/tests/consumer.test.ts", specifier: "./fixture.js", host: "node" };
    const mappingReason: unknown = expect.stringContaining("rootDir/outDir mapping");
    const expectations = new Map([
      [true, { status: "resolved", sourceTarget: "services/api/tests/fixture.ts" }],
      [false, { status: "unknown", reason: mappingReason }],
    ]);
    for (const testOnly of [testFirst, !testFirst, testFirst]) {
      const result = shared.resolve({ ...edge, testOnly });
      expect(result).toMatchObject(expectations.get(testOnly)!);
    }
  });
  it("recognizes tsx test commands only when the primary test script names the importing test", () => {
    const { root, resolver } = fixture();
    const manifest = parseFixtureJson(fs.readFileSync(path.join(root, "services/api/package.json"), "utf8"));
    manifest.scripts = { dev: "tsx src/main.ts", test: "tsx --test tests/*.test.ts" };
    write(root, "services/api/package.json", manifest);
    write(root, "services/api/tests/consumer.test.ts", 'import { fixture } from "./fixture.js";\n');
    write(root, "services/api/tests/fixture.ts", "export const fixture = 1;\n");

    expect(resolver().resolve({ path: "services/api/tests/consumer.test.ts", specifier: "./fixture.js", host: "node", testOnly: true }))
      .toMatchObject({ status: "resolved", target: "services/api/tests/fixture.ts", sourceTarget: "services/api/tests/fixture.ts" });
  });
  it("does not resolve declaration-only peers as runtime test modules", () => {
    const { root, resolver } = fixture();
    const manifest = parseFixtureJson(fs.readFileSync(path.join(root, "services/api/package.json"), "utf8"));
    manifest.scripts = { test: "tsx --test tests/*.test.ts" };
    write(root, "services/api/package.json", manifest);
    write(root, "services/api/tests/consumer.test.ts", 'import "./helper.d.js";\n');
    write(root, "services/api/tests/helper.d.ts", "export declare const helper: number;\n");

    expect(resolver().resolve({ path: "services/api/tests/consumer.test.ts", specifier: "./helper.d.js", host: "node", testOnly: true }))
      .toMatchObject({ status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping") });
  });
  it("resolves package-import declaration targets for type imports only", () => {
    const { root, resolver } = fixture();
    const manifest = parseFixtureJson(fs.readFileSync(path.join(root, "services/api/package.json"), "utf8"));
    manifest.imports = { "#src/*": "./src/*" };
    write(root, "services/api/package.json", manifest);
    write(root, "services/api/src/consumer.d.ts", 'import type { Model } from "#src/domain/model.js";\nexport type { Model };\n');
    write(root, "services/api/src/domain/model.d.ts", "export interface Model { id: string }\n");

    expect(resolver().resolve({ path: "services/api/src/consumer.d.ts", specifier: "#src/domain/model.js", kind: "type", host: "node" }))
      .toMatchObject({ status: "resolved", target: "services/api/src/domain/model.d.ts", sourceTarget: "services/api/src/domain/model.d.ts", via: "package-import" });
    expect(resolver().resolve({ path: "services/api/src/consumer.d.ts", specifier: "#src/domain/model.js", kind: "value", host: "node" }))
      .toMatchObject({ status: "unresolved" });
  });
  it("preserves test runner context through package-import aliases", () => {
    const { root, resolver } = fixture();
    const manifest = parseFixtureJson(fs.readFileSync(path.join(root, "services/api/package.json"), "utf8"));
    manifest.imports = { "#contract-order": "@shop/contracts/features/order" };
    manifest.scripts = { test: "node --import tsx --test tests/*.test.ts" };
    write(root, "services/api/package.json", manifest);
    write(root, "services/api/tests/consumer.test.ts", 'import "#contract-order";\n');
    fs.rmSync(path.join(root, "packages/nested/contracts/src/order.js"));
    write(root, "packages/nested/contracts/src/order.ts", "export const order = 1;\n");

    expect(resolver().resolve({ path: "services/api/tests/consumer.test.ts", specifier: "#contract-order", host: "node", testOnly: true }))
      .toMatchObject({ status: "resolved", target: "packages/nested/contracts/src/order.ts", sourceTarget: "packages/nested/contracts/src/order.ts" });
  });
  it.each([
    { scripts: { dev: "tsx src/main.ts", test: "node --test tests/*.test.ts" }, file: "tests/consumer.test.ts" },
    { scripts: { test: "echo tsx --test tests/*.test.ts" }, file: "tests/consumer.test.ts" },
    { scripts: { test: "node --import tsx --test tests/unit/*.test.ts" }, file: "tests/e2e/consumer.test.ts" },
    { scripts: { test: "node --import tsx --test tests/*.test.ts && node --test" }, file: "tests/consumer.test.ts" },
    { scripts: { test: "node --import tsx --test" }, file: "tests/consumer.test.ts" },
  ])("does not infer a TS test runtime from ambiguous or uncovered commands (%j)", ({ scripts, file }) => {
    const { root, resolver } = fixture();
    const manifest = parseFixtureJson(fs.readFileSync(path.join(root, "services/api/package.json"), "utf8"));
    manifest.scripts = scripts;
    write(root, "services/api/package.json", manifest);
    write(root, `services/api/${file}`, 'import { fixture } from "./fixture.js";\n');
    write(root, `services/api/${path.posix.dirname(file)}/fixture.ts`, "export const fixture = 1;\n");

    expect(resolver().resolve({ path: `services/api/${file}`, specifier: "./fixture.js", host: "node", testOnly: true }))
      .toMatchObject({ status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping") });
  });
  it("requires declared Vitest file coverage and excludes its e2e scope", () => {
    const { root, config, resolver } = fixture();
    const application = config.model.applications.find(({ owner }) => "workspaceId" in owner && owner.workspaceId === "api")!;
    Object.assign(application, { profile: { id: "react-client" },
      paths: { source: "services/api/src", tests: "services/api/tests", features: "services/api/src/features" },
      testing: { environment: "jsdom", coverage: "none" } });
    write(root, "services/api/tests/src/features/orders/domain/consumer.unit.test.ts", 'import { fixture } from "./fixture.js";\n');
    write(root, "services/api/tests/src/features/orders/domain/fixture.ts", "export const fixture = 1;\n");
    write(root, "services/api/tests/e2e/consumer.e2e.test.ts", 'import { fixture } from "./fixture.js";\n');
    write(root, "services/api/tests/e2e/fixture.ts", "export const fixture = 1;\n");
    const resolveTest = (filename: string) => resolver().resolve({ path: `services/api/${filename}`, specifier: "./fixture.js", host: "node", testOnly: true });

    expect(resolveTest("tests/src/features/orders/domain/consumer.unit.test.ts")).toMatchObject({ status: "resolved",
      target: "services/api/tests/src/features/orders/domain/fixture.ts", sourceTarget: "services/api/tests/src/features/orders/domain/fixture.ts" });
    expect(resolveTest("tests/e2e/consumer.e2e.test.ts")).toMatchObject({ status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping") });
  });
  it("uses declared Vitest suites to resolve cross-owner TypeScript sources in tests", () => {
    const { root, config, resolver } = fixture();
    const importer = "services/api/tests/integration/consumer.integration.test.ts";
    const repositoryImporter = "tests/integration/consumer.integration.test.ts";
    write(root, importer, 'import { value } from "../../../../packages/nested/contracts/src/index.js";\n');
    write(root, repositoryImporter, 'import { value } from "../../packages/nested/contracts/src/index.js";\n');
    config.testingSystem = {
      apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1", owners: [
        { owner: "repository", sourceRoots: [], testRoot: "tests", management: "managed", reason: null },
        { owner: "application:api", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
        { owner: "package:contracts", sourceRoots: [], testRoot: "tests", management: "unmanaged", reason: "No fixture tests." },
      ],
      suites: [{ ...testingSuite("api-integration", "application:api", "services/api/tests/integration/**/*.test.ts"), cwd: "services/api" },
        testingSuite("repository-integration", "repository", "tests/integration/**/*.test.ts")],
      gates: [], requirements: [], quarantine: [], deviations: [],
    };
    const edge = { path: importer, specifier: "../../../../packages/nested/contracts/src/index.js", host: "node", testOnly: true };
    expect(resolver().resolve(edge)).toMatchObject({ status: "resolved", target: "packages/nested/contracts/src/index.ts" });
    expect(resolver().resolve({ ...edge, path: repositoryImporter, specifier: "../../packages/nested/contracts/src/index.js" }))
      .toMatchObject({ status: "resolved", target: "packages/nested/contracts/src/index.ts" });

    config.testingSystem.suites[0].files.exclude.push(importer);
    expect(resolver().resolve(edge)).toMatchObject({ status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping") });
  });
  it("resolves TypeScript peers for an exact package script launched with its declared tsx loader", () => {
    const { root, resolver } = fixture();
    const manifest = parseFixtureJson(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    manifest.devDependencies = { tsx: "^4.0.0" };
    manifest.scripts = { "logs:api": "node --conditions=development --import tsx scripts/tool.mts" };
    write(root, "package.json", manifest);
    write(root, "node_modules/tsx/package.json", { name: "tsx", version: "4.0.1" });
    write(root, "scripts/tool.mts", 'import "../services/api/src/main.js";\n');

    expect(resolver().resolve({ path: "scripts/tool.mts", specifier: "../services/api/src/main.js", host: "node" }))
      .toMatchObject({ status: "resolved", sourceMode: "tsx-script", target: "services/api/src/main.ts" });

    objectAt(manifest, "scripts")["logs:api"] = "node --import tsx --import custom-loader scripts/tool.mts";
    write(root, "package.json", manifest);
    expect(resolver().resolve({ path: "scripts/tool.mts", specifier: "../services/api/src/main.js", host: "node" }))
      .toMatchObject({ status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping") });
  });
  it.each([
    { runner: "vitest", runnerVersion: "5.1.2", environment: "node", bridgeVersion: null, command: null },
    { runner: "playwright", runnerVersion: "1.64.1", environment: "browser", bridgeVersion: null, command: null },
    { runner: "external", runnerVersion: "playwright/1.64.1", environment: "browser",
      bridgeVersion: "monoatlas.test-bridge/v1", command: { executable: "node", args: ["scripts/playwright-bridge.mjs"] } },
  ] satisfies Pick<Suite, "runner" | "runnerVersion" | "environment" | "bridgeVersion" | "command">[])("resolves local TypeScript peers for a declared $runner suite", (runner) => {
    const { root, config, resolver } = fixture();
    const tests = "services/api/tests/integration";
    const candidate = `${tests}/consumer.integration.test.ts`;
    const excluded = `${tests}/excluded.integration.test.ts`;
    const helper = `${tests}/helper.ts`;
    for (const file of [candidate, excluded]) write(root, file, 'import { helper } from "./helper.js";\n');
    write(root, helper, "export const helper = 1;\n");
    const suite: Suite = { ...testingSuite("api-integration", "application:api", `${tests}/*.integration.test.ts`),
      ...runner, kind: "integration" };
    suite.files.exclude.push(excluded);
    config.testingSystem = {
      apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [
        { owner: "application:api", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
        { owner: "package:contracts", sourceRoots: [], testRoot: "tests", management: "unmanaged", reason: "No fixture tests." },
      ],
      suites: [suite], gates: [], requirements: [], quarantine: [], deviations: [],
    };

    const { resolve } = resolver();
    expect(resolve({ path: candidate, specifier: "./helper.js", testOnly: true }))
      .toMatchObject({ status: "resolved", target: helper, sourceTarget: helper });
    expect(resolve({ path: excluded, specifier: "./helper.js", testOnly: true })).toMatchObject({ status: "unknown" });
    expect(resolve({ path: candidate, specifier: "./helper.js", testOnly: false })).toMatchObject({ status: "unknown" });
  });
  it("resolves managed Vitest package test peers only within the selected Node test plan", () => {
    const { root, config, resolver } = fixture();
    const packagePlan = { path: "packages/nested/contracts", source: "src", tests: "tests", environment: "node", coverage: "none" } as const;
    config.tooling.paths.packages = "packages";
    config.tooling.testing.packages = [packagePlan];
    const importer = "packages/nested/contracts/tests/src/consumer.unit.test.ts";
    const outsideInclude = "packages/nested/contracts/tests/src/support-helper.ts";
    write(root, importer, 'import { fixture } from "./fixture.js";\n');
    write(root, "packages/nested/contracts/tests/src/fixture.ts", "export const fixture = 1;\n");
    write(root, outsideInclude, 'import { fixture } from "./fixture.js";\n');

    expect(resolver().resolve({ path: importer, specifier: "./fixture.js", host: "node", testOnly: true }))
      .toMatchObject({ status: "resolved", target: "packages/nested/contracts/tests/src/fixture.ts", sourceTarget: "packages/nested/contracts/tests/src/fixture.ts" });
    expect(resolver().resolve({ path: outsideInclude, specifier: "./fixture.js", host: "node", testOnly: true }))
      .toMatchObject({ status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping") });
    expect(resolver().resolve({ path: importer, specifier: "./fixture.js", host: "node", testOnly: false }))
      .toMatchObject({ status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping") });

    write(root, "packages/nested/contracts/tests/src/fixture.tsx", "export const fixture = 1;\n");
    fs.rmSync(path.join(root, "packages/nested/contracts/tests/src/fixture.ts"));
    expect(resolver().resolve({ path: importer, specifier: "./fixture.js", host: "node", testOnly: true }))
      .toMatchObject({ status: "resolved", target: "packages/nested/contracts/tests/src/fixture.tsx" });

    config.tooling.testing.packages = null;
    expect(resolver().resolve({ path: importer, specifier: "./fixture.js", host: "node", testOnly: true }))
      .toMatchObject({ status: "unknown", reason: expect.stringContaining("rootDir/outDir mapping") });
  });
  it("separates missing install from hoisting authorization and checks installed versions", () => {
    const { root, resolver } = fixture();
    fs.rmSync(path.join(root, "node_modules/@shop/contracts"));
    expect(resolver().resolve(edge)).toMatchObject({ status: "unresolved", toWorkspaceId: "contracts" });
    write(root, "node_modules/hoisted/package.json", { name: "hoisted", version: "2.0.0", main: "index.js" });
    write(root, "node_modules/hoisted/index.js", "exports.x = 1;\n");
    expect(resolver().resolve({ ...edge, specifier: "hoisted" })).toMatchObject({ status: "resolved", packageName: "hoisted" });
    write(root, "services/api/package.json", { name: "api", dependencies: { hoisted: "^1.0.0" } });
    expect(resolver().resolve({ ...edge, specifier: "hoisted" })).toMatchObject({ status: "unresolved", reason: expect.stringContaining("does not satisfy") });
  });
  it("resolves common extensionless CJS loads and distinguishes installed external versions from same-name workspaces", () => {
    const { root, resolver } = fixture();
    write(root, "services/api/src/helper.js", "exports.value = 1;\n");
    expect(resolver().resolve({ ...edge, form: "require", specifier: "./helper" })).toMatchObject({ status: "resolved", target: "services/api/src/helper.js" });
    write(root, "services/api/node_modules/@shop/contracts/package.json", { name: "@shop/contracts", version: "2.0.0", main: "./index" });
    write(root, "services/api/node_modules/@shop/contracts/index.js", "exports.value = 2;\n");
    write(root, "services/api/package.json", { name: "api", dependencies: { "@shop/contracts": "^2.0.0" } });
    expect(resolver().resolve({ ...edge, form: "require" })).toMatchObject({ status: "resolved", installedVersion: "2.0.0", toWorkspaceId: null });
  });
  it("extracts value/type/reexports/CJS while retaining computed and shadowed unknowns", () => {
    const { root, config, inventory } = fixture();
    write(root, "services/api/src/main.ts", "import type { A } from '@shop/contracts/features/order';\nexport { order } from '@shop/contracts/features/order';\nconst x = import(name);\nconst y = import('@shop/contracts/features/order');\nfunction wrapper(require: Function) { return require('other'); }\ntype T = import('@shop/contracts/features/order').T;\n");
    write(root, "services/api/src/load.cts", "const value = require('@shop/contracts/features/order');\n");
    const graph = observeWorkspaceImports({ root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    expect(graph.errors).toEqual([]);
    expect(graph.edges.filter((item) => item.kind === "type")).toHaveLength(2);
    expect(graph.edges).toEqual(expect.arrayContaining([expect.objectContaining({ form: "re-export", status: "resolved" }), expect.objectContaining({ form: "require", status: "resolved" })]));
    const knownDynamicImport = graph.edges.find((item) => item.form === "dynamic-import" && item.specifier === "@shop/contracts/features/order");
    expect(knownDynamicImport).toMatchObject({ status: "resolved" });
    expect(knownDynamicImport).not.toHaveProperty("code");
    expect(graph.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({ specifier: null }),
      expect.objectContaining({ specifier: "other" }),
    ]));
  });
  it("resolves locally bound createRequire calls when their import.meta anchor is static", () => {
    const { root, config, inventory } = fixture();
    write(root, "services/api/src/load.mjs", [
      "import { createRequire as makeRequire } from 'node:module';",
      "const require = makeRequire(import.meta.url);",
      "require('@shop/contracts/features/order');",
    ].join("\n"));
    write(root, "services/api/src/namespace.mjs", [
      "import * as nodeModule from 'node:module';",
      "const require = nodeModule.createRequire(import.meta.url);",
      "require('@shop/contracts/features/order');",
    ].join("\n"));
    write(root, "services/api/src/mutable.mjs", [
      "import { createRequire } from 'node:module';",
      "let require = createRequire(import.meta.url);",
      "require('@shop/contracts/features/order');",
    ].join("\n"));
    write(root, "services/api/src/uninitialized.mjs", "let require; require('@shop/contracts/features/order');\n");
    write(root, "services/api/src/shadowed.mjs", [
      "import { createRequire } from 'node:module';",
      "export function load(createRequire) {",
      "  const require = createRequire(import.meta.url);",
      "  return require('@shop/contracts/features/order');",
      "}",
    ].join("\n"));
    const graph = observeWorkspaceImports({ root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    expect(graph.errors).toEqual([]);
    for (const filename of ["load.mjs", "namespace.mjs"]) {
      const path = `services/api/src/${filename}`;
      expect(graph.edges).toContainEqual(expect.objectContaining({
        path, form: "require", specifier: "@shop/contracts/features/order",
        status: "resolved", toWorkspaceId: "contracts", target: "packages/nested/contracts/src/order.js",
      }));
      expect(graph.unknown).not.toContainEqual(expect.objectContaining({ path, specifier: "@shop/contracts/features/order" }));
    }
    for (const filename of ["mutable.mjs", "uninitialized.mjs", "shadowed.mjs"]) {
      expect(graph.unknown).toContainEqual(expect.objectContaining({
        path: `services/api/src/${filename}`, specifier: "@shop/contracts/features/order",
      }));
    }
  });
  it("resolves bounded Vite URL asset globs against inventoried files", () => {
    const { root, config, inventory } = fixture();
    write(root, "services/api/src/main.ts", [
      "const sounds = import.meta.glob<string>(['./assets/*.wav', './assets/{one,two}.json'], { query: '?url&no-inline', import: 'default' });",
      "void sounds;",
    ].join("\n"));
    write(root, "services/api/src/assets/one.wav", "one");
    write(root, "services/api/src/assets/two.wav", "two");
    write(root, "services/api/src/assets/one.json", "{}");
    write(root, "services/api/src/assets/two.json", "{}");
    const cacheDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-vite-import-facts-"));
    roots.push(cacheDirectory);
    const observe = () => observeWorkspaceImports({
      root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext(), cacheDirectory,
    });
    const graph = observe();

    expect(graph.errors).toEqual([]);
    expect(graph.edges.filter(({ form }) => form === "vite-glob")).toEqual(expect.arrayContaining([
      expect.objectContaining({ specifier: "./assets/one.wav?url&no-inline", status: "resolved", asset: true, assetQuery: "url&no-inline" }),
      expect.objectContaining({ specifier: "./assets/two.wav?url&no-inline", status: "resolved", asset: true, assetQuery: "url&no-inline" }),
      expect.objectContaining({ specifier: "./assets/one.json?url&no-inline", status: "resolved", asset: true }),
      expect.objectContaining({ specifier: "./assets/two.json?url&no-inline", status: "resolved", asset: true }),
    ]));
    expect(graph.unknown).toEqual([]);
    write(root, "services/api/src/assets/new.wav", "new");
    const next = observe();
    expect(next.cache!.hits).toBeGreaterThan(0);
    expect(next.edges).toContainEqual(expect.objectContaining({
      form: "vite-glob", specifier: "./assets/new.wav?url&no-inline", status: "resolved",
    }));
  });
  it("resolves eager Vite value and URL globs with their distinct edge semantics", () => {
    const { root, config, inventory } = fixture();
    write(root, "services/api/src/main.ts", [
      "const manifests = import.meta.glob('./assets/*.json', { eager: true, import: 'default' });",
      "const images = import.meta.glob('./assets/*.png', { eager: true, import: 'default', query: '?url' });",
      "const downloads = import.meta.glob('./assets/*.png', { eager: true, import: 'default', query: '?url&no-inline' });",
      "void [manifests, images, downloads];",
    ].join("\n"));
    write(root, "services/api/src/assets/manifest-one.json", "{}");
    write(root, "services/api/src/assets/manifest-two.json", "{}");
    write(root, "services/api/src/assets/one.png", "one");
    write(root, "services/api/src/assets/two.png", "two");
    const graph = observeWorkspaceImports({ root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    const globEdges = graph.edges.filter(({ form }) => form === "vite-glob");

    expect(globEdges).toEqual(expect.arrayContaining([
      expect.objectContaining({ specifier: "./assets/manifest-one.json", status: "resolved",
        sourceTarget: "services/api/src/assets/manifest-one.json" }),
      expect.objectContaining({ specifier: "./assets/manifest-two.json", status: "resolved",
        sourceTarget: "services/api/src/assets/manifest-two.json" }),
      expect.objectContaining({ specifier: "./assets/one.png?url", status: "resolved", asset: true, assetQuery: "url", sourceTarget: null }),
      expect.objectContaining({ specifier: "./assets/two.png?url", status: "resolved", asset: true, assetQuery: "url", sourceTarget: null }),
      expect.objectContaining({ specifier: "./assets/one.png?url&no-inline", status: "resolved", asset: true, assetQuery: "url&no-inline" }),
    ]));
    expect(graph.unknown).toEqual([]);
  });
  it("keeps dynamic, unsupported and unmatched Vite globs unknown", () => {
    const { root, config, inventory } = fixture();
    write(root, "services/api/src/main.ts", [
      "import.meta.glob();",
      "import.meta.glob(dynamicPattern, { query: '?url&no-inline', import: 'default' });",
      "import.meta.glob('./assets/*.wav', { query: '?raw', import: 'default' });",
      "import.meta.glob('./assets/*.wav', { eager: dynamicEager, import: 'default' });",
      "import.meta.glob('./assets/*.wav', { eager: true, import: 'default', query: dynamicQuery });",
      "import.meta.glob('./missing/*.wav', { query: '?url&no-inline', import: 'default' });",
      "import.meta.glob('/assets/*.wav', { query: '?url&no-inline', import: 'default' });",
    ].join("\n"));
    const graph = observeWorkspaceImports({ root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext() });

    expect(graph.unknown.map(({ reason }) => reason)).toEqual([
      "Vite glob patterns must be static string literals.",
      "Vite glob patterns must be static string literals.",
      expect.stringContaining("Vite glob recognition requires"),
      expect.stringContaining("Vite glob recognition requires"),
      expect.stringContaining("Vite glob recognition requires"),
      "Vite glob pattern matched no inventoried files.",
      "Only relative Vite glob patterns are statically recognized.",
    ]);
  });
  it("recognizes runtime-reported node: builtins and keeps nonexistent prefixed modules unknown", () => {
    const { root, config, inventory } = fixture();
    const builtins = ["node:test", "node:test/reporters", "node:sea"].filter(isBuiltin);
    expect(builtins).toContain("node:test");
    write(root, "services/api/src/main.ts", [
      ...builtins.map((specifier) => `import ${JSON.stringify(specifier)};`),
      "import 'node:nonexistent';",
    ].join("\n"));

    const graph = observeWorkspaceImports({ root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    expect(graph.errors).toEqual([]);
    for (const specifier of builtins) {
      expect(graph.edges).toContainEqual(expect.objectContaining({ specifier, status: "builtin", target: specifier }));
    }
    expect(graph.unknown).toContainEqual(expect.objectContaining({
      specifier: "node:nonexistent", status: "unknown", reason: "URL, absolute or custom module loader.",
    }));
  });
  it("keeps parser errors separate from unresolved imports", () => {
    const { root, inventory } = fixture();
    write(root, "services/api/src/main.ts", "import 'missing';\n");
    write(root, "services/api/src/broken.ts", "const = ;\n");
    const graph = observeWorkspaceImports({ root, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    expect(graph.edges.find(({ specifier }) => specifier === "missing")).not.toHaveProperty("code");
    expect(graph.errors[0]).toMatchObject({ code: "parse-error" });
    expect(graph.prerequisites[0]).toMatchObject({ code: "unresolved", specifier: "missing" });
  });
  it("reviews only unknown dynamic loads with an exact file and call match", () => {
    const { root, config, inventory } = fixture();
    const filename = "services/api/src/main.ts";
    const matchedCall = "import(loadModule())";
    const unmatchedCall = "require(loadLegacyModule())";
    const observe = () => observeWorkspaceImports({ root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    write(root, filename, `${matchedCall};\n${matchedCall};\n${unmatchedCall};\nimport "missing-package";\n`);
    config.tooling = { ...(config.tooling ?? {}), reviewedDynamicLoads: [
      { path: filename, line: 1, column: 1, code: matchedCall, reason: "The loader is selected by a validated plugin registry." },
      { path: filename, line: 1, column: 2, code: "require(loadDifferentModule())", reason: "This call has a different expression." },
      { path: "services/api/src/other.ts", line: 1, column: 1, code: unmatchedCall, reason: "This entry has a different file." },
    ] };

    const graph = observe();
    const matched = graph.edges.find(({ code }) => code === matchedCall);
    const secondMatchedTextCall = graph.edges.find(({ code, line }) => code === matchedCall && line === 2);
    const unmatched = graph.edges.find(({ code }) => code === unmatchedCall);
    const missing = graph.edges.find(({ specifier }) => specifier === "missing-package");
    expect(matched).toMatchObject({ status: "unknown", path: filename, line: 1, column: 1, code: matchedCall,
      dynamicLoadReview: { reason: "The loader is selected by a validated plugin registry." } });
    expect(secondMatchedTextCall).toMatchObject({ status: "unknown", path: filename, code: matchedCall, line: 2 });
    expect(secondMatchedTextCall).not.toHaveProperty("dynamicLoadReview");
    expect(unmatched).toMatchObject({ status: "unknown", path: filename, code: unmatchedCall });
    expect(unmatched).not.toHaveProperty("dynamicLoadReview");
    expect(missing).toMatchObject({ status: "unresolved", specifier: "missing-package" });
    expect(missing).not.toHaveProperty("code");
    expect(graph.unknown).toContainEqual(expect.objectContaining({ code: matchedCall, dynamicLoadReview: { reason: "The loader is selected by a validated plugin registry." } }));

    const newCall = "import(loadNewModule())";
    write(root, filename, `${newCall};\n`);
    const refreshed = observe().unknown.find((fact) => "code" in fact && fact.path === filename && fact.code === newCall);
    expect(refreshed).toMatchObject({ status: "unknown", code: newCall });
    expect(refreshed).not.toHaveProperty("dynamicLoadReview");
  });
  it("retains member loader calls and shadowed destructured require as unknown", () => {
    const { root, inventory } = fixture();
    write(root, "services/api/src/main.ts", "module.require('@shop/contracts');\nfunction run({ require }) { require('@shop/contracts'); }\n");
    const graph = observeWorkspaceImports({ root, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    expect(graph.edges).toHaveLength(2);
    expect(graph.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({ specifier: "@shop/contracts" }),
    ]));
  });
  it("keeps inline type syntax separate from verbatim emit's runtime side effects", () => {
    const { root, inventory } = fixture();
    write(root, "services/api/src/main.ts", "import { type Order } from '@shop/contracts/features/order';\n");
    const observe = (projects: NonNullable<Parameters<typeof observeWorkspaceImports>[0]>["projects"]) => observeWorkspaceImports({ root, inventory: inventory(), projects, resolverContext: createResolverContext() });
    expect(observe([]).unknown).toEqual(expect.arrayContaining([expect.objectContaining({ runtime: "unknown" })]));
    const project = { workspaceId: "api", path: "services/api/tsconfig.json", fileNames: [path.join(root, "services/api/src/main.ts")], options: { verbatimModuleSyntax: true } };
    expect(observe([project]).edges[0]).toMatchObject({ kind: "type", runtime: "value", status: "resolved" });
    project.options.verbatimModuleSyntax = false;
    expect(observe([project]).edges[0]).toMatchObject({ kind: "type", runtime: "erased" });
    const overlappingProject = { ...project, path: "services/api/tsconfig.tests.json", options: { verbatimModuleSyntax: true } };
    expect(observe([project, overlappingProject]).edges[0]).toMatchObject({ kind: "type", runtime: "unknown" });
  });

  it("reuses only parsed syntax facts while resolving changed exports and host conditions afresh", () => {
    const { root, config, inventory } = fixture();
    const cacheParent = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-import-facts-"));
    roots.push(cacheParent);
    const cacheDirectory = path.join(cacheParent, "cache");
    write(root, "packages/nested/contracts/src/next.ts", "export const order = 1;\n");
    write(root, "packages/nested/contracts/src/browser.ts", "export const order = 2;\n");
    const contractProject = { path: "packages/nested/contracts/tsconfig.json", workspaceId: "contracts",
      options: { rootDir: path.join(root, "packages/nested/contracts/src"), outDir: path.join(root, "packages/nested/contracts/dist") },
      fileNames: ["index.ts", "next.ts", "browser.ts"].map((name) => path.join(root, "packages/nested/contracts/src", name)) };
    const observe = (sourceInventory = inventory()) => observeWorkspaceImports({ root, config, inventory: sourceInventory,
      projects: [contractProject], resolverContext: createResolverContext(), cacheDirectory });
    write(root, "services/api/src/main.ts", "import { order } from '@shop/contracts';\nvoid order;\n");

    const cold = observe();
    const warm = observe();
    expect(cold.edges).toEqual(warm.edges);
    expect(cold.cache).toMatchObject({ kind: "import-syntax", misses: expect.any(Number), writes: expect.any(Number) });
    expect(warm.cache!.hits).toBeGreaterThan(0);
    const firstEdge = warm.edges.find((edge) => edge.path === "services/api/src/main.ts");
    expect(firstEdge!.status).toBe("missing-artifact");

    write(root, "packages/nested/contracts/package.json", { name: "@shop/contracts", version: "1.0.0", type: "module",
      exports: { ".": { types: "./dist/index.d.ts", browser: "./dist/browser.js", node: { import: "./dist/next.js", require: "./dist/index.cjs" } },
        "./features/*": "./src/*.js", "./features/private/*": null }, imports: { "#local": "./src/internal.js" } });
    write(root, "packages/nested/contracts/dist/next.js", "export const order = 1;\n");
    write(root, "packages/nested/contracts/dist/browser.js", "export const order = 2;\n");
    const nodeGraph = observe();
    expect(nodeGraph.edges.find((edge) => edge.path === "services/api/src/main.ts"))
      .toMatchObject({ status: "resolved", target: "packages/nested/contracts/dist/next.js" });

    const browserInventory = inventory();
    browserInventory.files.find((file) => file.path === "services/api/src/main.ts")!.hosts = ["browser"];
    const browserGraph = observe(browserInventory);
    expect(browserGraph.edges.find((edge) => edge.path === "services/api/src/main.ts"))
      .toMatchObject({ status: "resolved", target: "packages/nested/contracts/dist/browser.js" });
  });

  it("keys syntax facts by source bytes even when a source file keeps its mtime", () => {
    const { root, config, inventory } = fixture();
    const cacheParent = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-import-facts-"));
    roots.push(cacheParent);
    const cacheDirectory = path.join(cacheParent, "cache");
    const observe = () => observeWorkspaceImports({ root, config, inventory: inventory(), projects: [],
      resolverContext: createResolverContext(), cacheDirectory });
    const filename = path.join(root, "services/api/src/main.ts");
    write(root, "services/api/src/main.ts", "import './first.js';\n");
    const initial = fs.statSync(filename);
    const first = observe();
    write(root, "services/api/src/main.ts", "import './other.js';\n");
    fs.utimesSync(filename, initial.atime, initial.mtime);
    const edited = observe();
    expect(edited.edges.find((edge) => edge.path === "services/api/src/main.ts")!.specifier).toBe("./other.js");
    expect(edited.cache!.misses).toBeGreaterThan(0);
    expect(first.edges.find((edge) => edge.path === "services/api/src/main.ts")!.specifier).toBe("./first.js");
  });

  it("re-resolves cached syntax after project path configuration changes", () => {
    const { root, config, inventory } = fixture();
    const cacheParent = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-import-facts-"));
    roots.push(cacheParent);
    const cacheDirectory = path.join(cacheParent, "cache");
    const importer = path.join(root, "services/api/src/main.ts");
    write(root, "services/api/src/main.ts", "import { value } from '@local/value';\nvoid value;\n");
    write(root, "services/api/src/first/value.ts", "export const value = 1;\n");
    write(root, "services/api/src/second/value.ts", "export const value = 2;\n");
    const project = { path: "services/api/tsconfig.json", workspaceId: "api", fileNames: [importer],
      options: { baseUrl: root, paths: { "@local/*": ["services/api/src/first/*"] } } };
    const observe = () => observeWorkspaceImports({ root, config, inventory: inventory(), projects: [project],
      resolverContext: createResolverContext(), cacheDirectory });

    const first = observe();
    const firstEdge = first.edges.find((edge) => edge.path === "services/api/src/main.ts");
    expect(firstEdge).toMatchObject({ status: "resolved", target: "services/api/src/first/value.ts" });
    project.options.paths["@local/*"] = ["services/api/src/second/*"];
    const second = observe();
    expect(second.cache!.hits).toBeGreaterThan(0);
    expect(second.edges.find((edge) => edge.path === "services/api/src/main.ts"))
      .toMatchObject({ status: "resolved", target: "services/api/src/second/value.ts" });
  });

  it.each(["vite.config.ts", "electron.vite.config.ts"])("classifies %s as tooling while checking production imports", (filename) => {
    const { root, config, inventory } = fixture();
    write(root, "services/api/package.json", {
      name: "@shop/api", version: "1.0.0", devDependencies: { vite: "^6.0.0" },
    });
    const configPath = `services/api/${filename}`;
    write(root, configPath, 'import { defineConfig } from "vite";\nexport default defineConfig({});\n');
    write(root, "services/api/src/runtime.ts", 'import { defineConfig } from "vite";\nvoid defineConfig({});\n');
    write(root, "node_modules/vite/package.json", { name: "vite", version: "6.0.0", main: "index.js" });
    write(root, "node_modules/vite/index.js", "exports.defineConfig = (config) => config;\n");

    const graph = observeWorkspaceImports({ root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    const configEdge = graph.edges.find((edge) => edge.path === configPath);
    const productionEdge = graph.edges.find((edge) => edge.path === "services/api/src/runtime.ts");

    expect(configEdge).toMatchObject({ status: "resolved", toolingConfig: true, packageName: "vite" });
    expect(productionEdge).toMatchObject({ status: "resolved", toolingConfig: false, packageName: "vite" });
    expect(evaluateWorkspaceGraphResult(graph).findings.map(({ ruleId, path }) => ({ ruleId, path })))
      .toEqual([{ ruleId: "DEPS-015", path: "services/api/src/runtime.ts" }]);
  });

  it("checks explicitly declared tooling when a value import reaches it from production", () => {
    const { root, config, inventory } = fixture();
    const workspace = "services/api";
    const declaration = Object.fromEntries(Object.entries(config).filter(([key]) => key !== "model"));
    config.workspaces.api.toolingEntries = ["build.mjs", "scripts/bundle.mjs"];
    config.model = resolveRepositoryModel(declaration);
    write(root, `${workspace}/package.json`, { name: "@shop/api", version: "1.0.0", devDependencies: { esbuild: "*" } });
    write(root, "node_modules/esbuild/package.json", { name: "esbuild", version: "1.0.0", main: "index.js" });
    write(root, "node_modules/esbuild/index.js", "exports.build = () => {};");
    write(root, `${workspace}/build.mjs`, 'import "./scripts/bundle.mjs";');
    write(root, `${workspace}/scripts/bundle.mjs`, 'import "esbuild";');
    write(root, `${workspace}/src/build.mjs`, 'import "esbuild";');
    const graph = () => observeWorkspaceImports({ root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    const devDependencyFindings = () => evaluateWorkspaceGraphResult(graph()).findings
      .filter(({ ruleId }) => ruleId === "DEPS-015").map(({ path }) => path);
    expect(devDependencyFindings()).toEqual([`${workspace}/src/build.mjs`]);

    write(root, `${workspace}/src/runtime.mjs`, 'import "../build.mjs";');
    expect(devDependencyFindings().sort()).toEqual([`${workspace}/scripts/bundle.mjs`, `${workspace}/src/build.mjs`].sort());
  });

  it("rejects tooling entries that are invalid or cannot be observed", () => {
    const { config, inventory } = fixture();
    const declaration = Object.fromEntries(Object.entries(config).filter(([key]) => key !== "model"));
    config.workspaces.api.toolingEntries = ["../build.mjs"];
    expect(() => resolveRepositoryModel(declaration)).toThrow(/toolingEntries\.0.*workspace-relative/);
    config.workspaces.api.toolingEntries = ["missing-build.mjs"];
    config.model = resolveRepositoryModel(declaration);
    expect(inventory().issues).toContainEqual(expect.objectContaining({
      field: "workspaces.api.toolingEntries", code: "unavailable-tooling-entry",
      message: expect.stringContaining("services/api/missing-build.mjs"),
    }));
  });

  it.each([
    { workspace: "services/api", manifest: "services/api/package.json", source: "services/api/src/runtime.ts" },
    { workspace: "packages/nested/contracts", manifest: "packages/nested/contracts/package.json", source: "packages/nested/contracts/src/runtime.ts" },
  ])("treats vitest/config imports at the $workspace root as tooling, while checking production imports", ({ workspace, manifest, source }) => {
    const { root, config, inventory } = fixture();
    const workspaceManifest = parseFixtureJson(fs.readFileSync(path.join(root, manifest), "utf8"));
    workspaceManifest.devDependencies = { vitest: "5.1.2" };
    write(root, manifest, workspaceManifest);
    write(root, "node_modules/vitest/package.json", {
      name: "vitest",
      version: "5.1.2",
      exports: { "./config": "./config.js" },
    });
    write(root, "node_modules/vitest/config.js", "export const defineConfig = (value) => value;\n");
    write(root, `${workspace}/vitest.config.ts`, 'import { defineConfig } from "vitest/config";\nexport default defineConfig({});\n');
    write(root, source, 'import { defineConfig } from "vitest/config";\nvoid defineConfig({});\n');

    const observedInventory = inventory();
    expect(observedInventory.files.find((file) => file.path === `${workspace}/vitest.config.ts`))
      .toMatchObject({ testOnly: false, toolingConfig: true });
    const graph = observeWorkspaceImports({ root, config, inventory: observedInventory, projects: [], resolverContext: createResolverContext() });
    const configEdge = graph.edges.find((edge) => edge.path === `${workspace}/vitest.config.ts`);
    const productionEdge = graph.edges.find((edge) => edge.path === source);

    expect(configEdge).toMatchObject({ status: "resolved", toolingConfig: true, testOnly: false, packageName: "vitest" });
    expect(productionEdge).toMatchObject({ status: "resolved", toolingConfig: false, packageName: "vitest" });
    const findings = evaluateWorkspaceGraphResult(graph).findings.map(({ ruleId, path }) => ({ ruleId, path }));
    expect(findings).toContainEqual({ ruleId: "DEPS-015", path: source });
    expect(findings).not.toContainEqual({ ruleId: "DEPS-015", path: `${workspace}/vitest.config.ts` });
  });

  it("keeps DEPS-003 active for an undeclared vitest/config tooling import without misclassifying it as DEPS-015", () => {
    const { root, config, inventory } = fixture();
    write(root, "services/api/vitest.config.js", 'import { defineConfig } from "vitest/config";\nexport default defineConfig({});\n');
    write(root, "node_modules/vitest/package.json", {
      name: "vitest",
      version: "5.1.2",
      exports: { "./config": "./config.js" },
    });
    write(root, "node_modules/vitest/config.js", "export const defineConfig = (value) => value;\n");

    const graph = observeWorkspaceImports({ root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    const configEdge = graph.edges.find((edge) => edge.path === "services/api/vitest.config.js");
    expect(configEdge).toMatchObject({ status: "resolved", toolingConfig: true, packageName: "vitest" });
    expect(evaluateWorkspaceGraphResult(graph).findings.map(({ ruleId, path }) => ({ ruleId, path })))
      .toEqual([{ ruleId: "DEPS-003", path: "services/api/vitest.config.js" }]);
  });

  it("uses a directly declared installed @types package for type-only imports and rejects value or hoisted-only use", () => {
    const { root, config, inventory } = fixture();
    const apiManifest = {
      name: "@shop/api",
      version: "1.0.0",
      devDependencies: { "@types/ws": "^8.0.0" },
    };
    write(root, "services/api/package.json", apiManifest);
    write(root, "services/api/node_modules/@types/ws/package.json", {
      name: "@types/ws", version: "8.5.14", types: "index.d.ts",
    });
    write(root, "services/api/node_modules/@types/ws/index.d.ts", 'declare module "ws" { export interface WebSocket {} }\n');
    write(root, "services/api/src/main.ts", 'import type { WebSocket } from "ws";\nlet socket: WebSocket;\nvoid socket;\n');

    const observe = () => observeWorkspaceImports({ root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    const typeGraph = observe();
    const typeEdge = typeGraph.edges.find((edge) => edge.path === "services/api/src/main.ts");
    expect(typeEdge).toMatchObject({
      specifier: "ws", packageName: "ws", kind: "type", runtime: "erased", status: "resolved", via: "types-package",
      declarationProvider: { kind: "types", packageName: "@types/ws", dependencySection: "devDependencies", installedVersion: "8.5.14" },
    });
    expect(evaluateWorkspaceGraphResult(typeGraph).findings.filter(({ ruleId }) => ruleId === "DEPS-003")).toEqual([]);

    write(root, "node_modules/ws/package.json", { name: "ws", version: "8.18.0", main: "index.js" });
    write(root, "node_modules/ws/index.js", "exports.WebSocket = class WebSocket {};\n");
    write(root, "services/api/src/main.ts", 'import { WebSocket } from "ws";\nvoid WebSocket;\n');
    const valueGraph = observe();
    expect(valueGraph.edges.find((edge) => edge.path === "services/api/src/main.ts"))
      .toMatchObject({ specifier: "ws", packageName: "ws", kind: "value", runtime: "value", status: "resolved" });
    expect(evaluateWorkspaceGraphResult(valueGraph).findings).toContainEqual(expect.objectContaining({
      ruleId: "DEPS-003", path: "services/api/src/main.ts",
    }));

    Reflect.deleteProperty(apiManifest, "devDependencies");
    write(root, "services/api/package.json", apiManifest);
    fs.mkdirSync(path.join(root, "node_modules/@types"), { recursive: true });
    fs.rmSync(path.join(root, "services/api/node_modules/@types/ws"), { recursive: true });
    const rootManifest = parseFixtureJson(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    rootManifest.devDependencies = { "@types/ws": "^8.0.0" };
    write(root, "package.json", rootManifest);
    write(root, "node_modules/@types/ws/package.json", {
      name: "@types/ws", version: "8.5.14", types: "index.d.ts",
    });
    write(root, "node_modules/@types/ws/index.d.ts", 'declare module "ws" { export interface WebSocket {} }\n');
    fs.rmSync(path.join(root, "node_modules/ws"), { recursive: true, force: true });
    write(root, "services/api/src/main.ts", 'import type { WebSocket } from "ws";\nlet socket: WebSocket;\nvoid socket;\n');
    const hoistedGraph = observe();
    const hoistedEdge = hoistedGraph.edges.find((edge) => edge.path === "services/api/src/main.ts");
    expect(hoistedEdge).toMatchObject({ specifier: "ws", packageName: "ws", kind: "type", runtime: "erased", status: "unresolved" });
    expect(hoistedEdge).not.toHaveProperty("declarationProvider");
    expect(evaluateWorkspaceGraphResult(hoistedGraph).findings).toContainEqual(expect.objectContaining({
      ruleId: "DEPS-003", path: "services/api/src/main.ts",
    }));
  });

  it("does not use an @types provider to bypass managed workspace export privacy or missing subpaths", () => {
    const { root, config, inventory } = fixture();
    write(root, "services/api/package.json", {
      name: "@shop/api", version: "1.0.0",
      dependencies: { "@shop/contracts": "workspace:*" },
      devDependencies: { "@types/shop__contracts": "^1.0.0" },
    });
    write(root, "services/api/node_modules/@types/shop__contracts/package.json", {
      name: "@types/shop__contracts", version: "1.0.0", types: "index.d.ts",
    });
    write(root, "services/api/node_modules/@types/shop__contracts/index.d.ts", 'declare module "@shop/contracts/features/private/secret" { export interface Secret {} }\n');
    write(root, "services/api/src/main.ts", 'import type { Secret } from "@shop/contracts/features/private/secret";\nlet secret: Secret;\nvoid secret;\n');

    const graph = observeWorkspaceImports({ root, config, inventory: inventory(), projects: [], resolverContext: createResolverContext() });
    expect(graph.edges.find((edge) => edge.path === "services/api/src/main.ts"))
      .toMatchObject({ specifier: "@shop/contracts/features/private/secret", packageName: "@shop/contracts", status: "blocked", public: false });
    expect(graph.edges.find((edge) => edge.path === "services/api/src/main.ts"))
      .not.toHaveProperty("declarationProvider");
  });
});

describe("repository selection in workspace inventory", () => {
  it("keeps exact declared inputs while excluding ignored siblings and configured ignores", () => {
    const { root, config } = fixture();
    const pkgRoot = "packages/nested/contracts";
    write(root, ".gitignore", `${pkgRoot}/src/generated/\nservices/api/src/system-operation.ts\ndist/\n!dist/\n`);
    write(root, `${pkgRoot}/src/generated/entry.ts`, "export {};\n");
    write(root, `${pkgRoot}/src/generated/sibling.ts`, "export {};\n");
    write(root, "services/api/src/system-operation.ts", "export {};\n");
    write(root, "services/api/src/manual.ts", "export {};\n");
    write(root, "dist/kept.ts", "export {};\n");
    const pkg = config.model.packages[0];
    const model = { ...config.model,
      packages: [{ ...pkg, policy: { ...pkg.policy, sourceEntrypoints: ["src/generated/entry.ts"] } }],
      system: { version: 1 as const, contracts: {}, consumers: {}, artifacts: { manual: { owner: { kind: "application" as const, id: "api" }, path: "services/api/src/manual.ts", sources: [], sourceFingerprint: "test" } },
        operations: { example: { owner: "api", method: "GET" as const, path: "/", source: "services/api/src/system-operation.ts",
          routeExport: "route", contract: { id: "example", responseStatuses: [200], schemas: {} } } },
        environment: { keys: {} }, authentication: { applications: {}, routes: {} } },
    };
    const configured = { ...config, model, tooling: { ...config.tooling, ignores: ["services/api/src/manual.ts"] } };
    const observed = discoverWorkspaceInventory({ root, config: configured });
    const files = observed.files.map(({ path: filename }) => filename);
    expect(files).toContain(`${pkgRoot}/src/generated/entry.ts`);
    expect(files).toContain("services/api/src/system-operation.ts");
    expect(files).toContain("dist/kept.ts");
    expect(files).not.toContain(`${pkgRoot}/src/generated/sibling.ts`);
    expect(files).not.toContain("services/api/src/manual.ts");
    expect(observed.excluded).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: `${pkgRoot}/src/generated/sibling.ts`, reason: "gitignore" }),
      expect.objectContaining({ path: "services/api/src/manual.ts", reason: "configured-ignore" }),
    ]));
  });
});

it("observes a declared manifest under an ignored parent without exposing its other files", () => {
  const { root, inventory } = fixture();
  write(root, ".gitignore", "packages/nested/\n");
  const observed = inventory();
  expect(observed.nodes.find((node) => node.id === "contracts")?.manifest.name).toBe("@shop/contracts");
  expect(observed.files.map((file) => file.path)).not.toContain("packages/nested/contracts/src/internal.js");
});


it("opens only re-included and tracked paths inside conventional output directories", () => {
  const { root, inventory } = fixture();
  execFileSync("git", ["init", "-q", root]);
  write(root, ".gitignore", "build/*\n!build/selected/\n");
  write(root, "build/selected/keep.ts", "export {};\n");
  write(root, "build/ignored.ts", "export {};\n");
  write(root, ".vite/tracked.ts", "export {};\n");
  write(root, ".vite/untracked.ts", "export {};\n");
  execFileSync("git", ["-C", root, "add", ".vite/tracked.ts"]);
  const result = inventory();
  const files = result.files.map((file) => file.path);
  expect(files).toContain("build/selected/keep.ts");
  expect(files).toContain(".vite/tracked.ts");
  expect(files).not.toContain("build/ignored.ts");
  expect(files).not.toContain(".vite/untracked.ts");
});
