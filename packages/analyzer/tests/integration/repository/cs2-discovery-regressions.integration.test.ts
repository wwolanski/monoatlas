/*
 * @scenario-id monoatlas-analyzer-repository-cs2-discovery-regressions
 * @targets package:analyzer
 * @scenario accepts only the explicitly unmanaged .monoatlas root and its package manifest
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: accepts only the explicitly unmanaged .monoatlas root and its package manifest
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { resolvePackageTarget } from "../../../src/features/repository/infrastructure/observation/package-target.js";
import { createResolverContext } from "../../../src/features/repository/infrastructure/observation/resolver-context.js";
import { discoverWorkspaceInventory, workspaceInputFingerprint } from "../../../src/features/repository/infrastructure/observation/workspace-inventory.js";
import { createWorkspaceResolver } from "../../../src/features/repository/infrastructure/observation/workspace-resolver.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function write(root: string, filename: string, value: unknown) {
  const absolute = path.join(root, filename);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, typeof value === "string" ? value : JSON.stringify(value, null, 2));
  return absolute;
}

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-cs2-discovery-"));
  roots.push(root);
  return root;
}

function modelConfig(options = {}) {
  const declarationConfig = repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [], ...options });
  declarationConfig.tooling.ignores = [];
  const config = Object.assign(declarationConfig, { model: resolveRepositoryModel(declarationConfig) });
  return config;
}

function workspaceConfig() {
  return modelConfig({
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units: [] }],
    packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@shop/contracts", capabilities: ["node"] }],
  });
}

function resolver(root: string, config: ReturnType<typeof modelConfig>, projects: Parameters<typeof createWorkspaceResolver>[0]["projects"] = []) {
  const inventory = discoverWorkspaceInventory({ root, config });
  expect(inventory.issues).toEqual([]);
  return createWorkspaceResolver({ root, config, inventory, projects, resolverContext: createResolverContext() });
}

describe("MonoAtlas workspace discovery audit regressions", () => {
  it("accepts only the explicitly unmanaged .monoatlas root and its package manifest", () => {
    const config = modelConfig({ unmanaged: [{ id: "metadata", workspaceId: "metadata", root: ".monoatlas", reason: "Repository metadata." }] });
    const root = makeRoot();
    write(root, "package.json", { name: "root", private: true, packageManager: "npm@10.0.0" });
    write(root, ".monoatlas/package.json", { name: "@monoatlas/metadata", private: true });

    const inventory = discoverWorkspaceInventory({ root, config });
    expect(inventory.issues).toEqual([]);
    expect(inventory.nodes.find(({ id }) => id === "metadata")).toMatchObject({
      root: ".monoatlas", manifestPath: ".monoatlas/package.json", managed: false,
    });

    const otherHiddenRoot = repositoryModelConfig({ apps: [], servers: [], packages: [],
      unmanaged: [{ id: "metadata", workspaceId: "metadata", root: ".monoatlas/private", reason: "Nested metadata." }] });
    expect(() => resolveRepositoryModel(otherHiddenRoot)).toThrow(/normalized repository-relative workspace directory/);

    const managedMetadataRoot = repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [
      { id: "metadata", workspaceId: "metadata", root: ".monoatlas", name: "@monoatlas/metadata", capabilities: ["node"] },
    ] });
    expect(() => resolveRepositoryModel(managedMetadataRoot)).toThrow(/normalized repository-relative workspace directory/);
  });

  it("does not report manifests in ignored output trees and still discovers a declared workspace there", () => {
    const config = modelConfig({ unmanaged: [
      { id: "generated-workspace", workspaceId: "generated-workspace", root: "out/tooling", reason: "Explicit unmanaged workspace." },
    ] });
    config.tooling.ignores = ["out/**", "desktop/test-results/**"];
    const root = makeRoot();
    write(root, "package.json", { name: "root", private: true, packageManager: "npm@10.0.0" });
    write(root, "out/tooling/package.json", { name: "@fixture/tooling" });
    write(root, "out/stray/package.json", { name: "@fixture/stray" });
    write(root, "desktop/test-results/package.json", { name: "@fixture/results" });

    const inventory = discoverWorkspaceInventory({ root, config });
    expect(inventory.nodes.map(({ id }) => id)).toEqual(["$root", "generated-workspace"]);
    expect(inventory.issues).toEqual([]);
  });

  it("filters ignored outputs from freshness while retaining required inputs and observed artifacts", () => {
    const config = modelConfig({ servers: [{ id: "api", workspaceId: "api", root: "services/api", units: [] }] });
    config.tooling.ignores = ["out/**", "desktop/test-results/**"];
    config.tooling.typescript.projects = ["out/project/tsconfig.json"];
    config.tooling.tools.typecheck.projects = ["out/project/tsconfig.json"];
    const root = makeRoot();
    write(root, "package.json", { name: "root", private: true, packageManager: "npm@10.0.0", workspaces: ["services/*"] });
    write(root, "package-lock.json", "lock-one");
    write(root, ".monoatlas/config.yaml", "repository: one\n");
    write(root, "services/api/package.json", { name: "@fixture/api", version: "1.0.0" });
    write(root, "out/project/tsconfig.json", { compilerOptions: { strict: true } });
    const generated = write(root, "out/generated.js", "first");
    const testResult = write(root, "desktop/test-results/report.json", "first");
    const linkedArtifact = write(root, "assets/license.txt", "license\n");
    fs.symlinkSync(linkedArtifact, path.join(root, "out/linked-license.txt"));

    const baseline = workspaceInputFingerprint(root, [], config);
    const observedBefore = workspaceInputFingerprint(root, ["out/generated.js"], config);
    fs.writeFileSync(generated, "second");
    fs.writeFileSync(testResult, "second");
    expect(workspaceInputFingerprint(root, [], config)).toBe(baseline);
    expect(workspaceInputFingerprint(root, ["out/generated.js"], config)).not.toBe(observedBefore);
    const ignoredLinkFingerprint = workspaceInputFingerprint(root, [], config);
    expect(ignoredLinkFingerprint).toBe(baseline);
    expect(workspaceInputFingerprint(root, ["out/linked-license.txt"], config)).not.toBe(ignoredLinkFingerprint);

    write(root, "out/project/tsconfig.json", { compilerOptions: { strict: false } });
    expect(workspaceInputFingerprint(root, [], config)).not.toBe(baseline);
    const afterProject = workspaceInputFingerprint(root, [], config);
    write(root, "services/api/package.json", { name: "@fixture/api", version: "1.0.1" });
    expect(workspaceInputFingerprint(root, [], config)).not.toBe(afterProject);
    const afterManifest = workspaceInputFingerprint(root, [], config);
    write(root, "package-lock.json", "lock-two");
    expect(workspaceInputFingerprint(root, [], config)).not.toBe(afterManifest);
    const afterLockfile = workspaceInputFingerprint(root, [], config);
    write(root, ".monoatlas/config.yaml", "repository: two\n");
    expect(workspaceInputFingerprint(root, [], config)).not.toBe(afterLockfile);
  });

  it("retains nested workspace inputs and explicitly observed artifacts beneath an ignored ancestor", () => {
    const config = modelConfig({ unmanaged: [
      { id: "tooling", workspaceId: "tooling", root: "out/tooling", reason: "Independent generated tooling project." },
    ] });
    config.tooling.ignores = ["out/**"];
    config.tooling.typescript.projects = ["out/tooling/tsconfig.json"];
    config.tooling.tools.typecheck.projects = ["out/tooling/tsconfig.json"];
    const root = makeRoot();
    write(root, "package.json", { name: "root", private: true, packageManager: "npm@10.0.0" });
    write(root, "out/tooling/package.json", { name: "@fixture/tooling", version: "1.0.0" });
    write(root, "out/tooling/package-lock.json", "nested lock one");
    write(root, "out/tooling/tsconfig.json", { compilerOptions: { strict: true } });
    const artifact = write(root, "out/tooling/generated.js", "first");
    write(root, "out/unrelated.js", "first");

    const baseline = workspaceInputFingerprint(root, [], config);
    fs.writeFileSync(path.join(root, "out/unrelated.js"), "second");
    expect(workspaceInputFingerprint(root, [], config)).toBe(baseline);
    const beforeArtifactChange = workspaceInputFingerprint(root, ["out/tooling/generated.js"], config);
    fs.writeFileSync(artifact, "second");
    expect(workspaceInputFingerprint(root, ["out/tooling/generated.js"], config)).not.toBe(beforeArtifactChange);

    const afterArtifact = workspaceInputFingerprint(root, [], config);
    write(root, "out/tooling/package.json", { name: "@fixture/tooling", version: "1.0.1" });
    expect(workspaceInputFingerprint(root, [], config)).not.toBe(afterArtifact);
    const afterManifest = workspaceInputFingerprint(root, [], config);
    write(root, "out/tooling/package-lock.json", "nested lock two");
    expect(workspaceInputFingerprint(root, [], config)).not.toBe(afterManifest);
    const afterLockfile = workspaceInputFingerprint(root, [], config);
    write(root, "out/tooling/tsconfig.json", { compilerOptions: { strict: false } });
    expect(workspaceInputFingerprint(root, [], config)).not.toBe(afterLockfile);
  });

  it("never traverses internal metadata or dependencies for required globs, but fingerprints observed artifacts", () => {
    const config = modelConfig();
    config.tooling.typescript.projects = ["node_modules/**/tsconfig.json", ".git/**/tsconfig.json", ".codegraph/**/tsconfig.json"];
    config.tooling.tools.typecheck.projects = [...config.tooling.typescript.projects];
    const root = makeRoot();
    write(root, "package.json", { name: "root", private: true, packageManager: "npm@10.0.0" });
    const dependencyManifest = write(root, "node_modules/example/package.json", { name: "example", version: "1.0.0" });
    write(root, "node_modules/example/tsconfig.json", { compilerOptions: { strict: true } });
    write(root, ".git/tsconfig.json", { compilerOptions: { strict: true } });
    write(root, ".git/config", "git metadata one");
    write(root, ".codegraph/tsconfig.json", { compilerOptions: { strict: true } });
    write(root, ".codegraph/index.json", "graph index one");

    const baseline = workspaceInputFingerprint(root, [], config);
    write(root, "node_modules/example/index.js", "dependency source");
    write(root, ".git/config", "git metadata two");
    write(root, ".codegraph/index.json", "graph index two");
    expect(workspaceInputFingerprint(root, [], config)).toBe(baseline);

    const beforeObservedChange = workspaceInputFingerprint(root, ["node_modules/example/package.json"], config);
    write(root, "node_modules/example/package.json", { name: "example", version: "1.0.1" });
    expect(workspaceInputFingerprint(root, ["node_modules/example/package.json"], config)).not.toBe(beforeObservedChange);
    expect(fs.existsSync(dependencyManifest)).toBe(true);
  });

  it("accepts tarballs only through file: and preserves workspace-link validation for link:", () => {
    const config = workspaceConfig();
    const root = makeRoot();
    write(root, "package.json", { name: "root", private: true, packageManager: "npm@10.0.0", workspaces: ["services/*", "packages/*"] });
    write(root, "services/api/package.json", { name: "@shop/api", version: "1.0.0",
      dependencies: { "@shop/contracts": "file:../../vendor/contracts.tgz" } });
    write(root, "packages/contracts/package.json", { name: "@shop/contracts", version: "1.0.0" });
    write(root, "vendor/contracts.tgz", "opaque tarball");

    expect(discoverWorkspaceInventory({ root, config }).issues).toEqual([]);
    write(root, "services/api/package.json", { name: "@shop/api", version: "1.0.0",
      dependencies: { "@shop/contracts": "link:../../vendor/contracts.tgz" } });
    expect(discoverWorkspaceInventory({ root, config }).issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "services/api/package.json#dependencies.@shop/contracts", code: "workspace-link" }),
    ]));
  });

  it("keeps NodeNext runtime .js targets and source .ts mappings separate", () => {
    const config = modelConfig({ servers: [{ id: "api", workspaceId: "api", root: "services/api", units: [] }] });
    const root = makeRoot();
    write(root, "package.json", { name: "root", private: true, packageManager: "npm@10.0.0", workspaces: ["services/*"] });
    write(root, "services/api/package.json", { name: "@fixture/api", version: "1.0.0" });
    const importer = "services/api/src/modules/lineups/presentation/routes.ts";
    const sourceTarget = "services/api/src/modules/lineups/domain/model.ts";
    const runtimeTarget = "services/api/dist/src/modules/lineups/domain/model.js";
    write(root, importer, "import { value } from \"../domain/model.js\";\nvoid value;\n");
    write(root, sourceTarget, "export const value = 1;\n");
    const project = { path: "services/api/tsconfig.json", workspaceId: "api", options: {
      rootDir: path.join(root, "services/api/src"), outDir: path.join(root, "services/api/dist/src"),
    }, fileNames: [path.join(root, sourceTarget)] };
    write(root, runtimeTarget, "export const value = 1;\n");
    const { resolve } = resolver(root, config, [project]);
    const request = { path: importer, specifier: "../domain/model.js", host: "node" };
    expect(resolve(request)).toMatchObject({ status: "resolved", target: runtimeTarget, sourceTarget, toWorkspaceId: "api" });

    fs.rmSync(path.join(root, runtimeTarget));
    expect(resolver(root, config, [project]).resolve(request)).toMatchObject({
      status: "missing-artifact", target: runtimeTarget, sourceTarget,
    });
    expect(resolver(root, config).resolve(request)).toMatchObject({ status: "unknown" });
  });

  it("resolves explicit Vite asset queries without treating assets as JavaScript modules", () => {
    const config = modelConfig({ servers: [{ id: "api", workspaceId: "api", root: "services/api", units: [] }] });
    const root = makeRoot();
    write(root, "package.json", { name: "root", private: true, packageManager: "npm@10.0.0", workspaces: ["services/*"] });
    write(root, "services/api/package.json", { name: "@fixture/api", version: "1.0.0" });
    const importer = "services/api/src/main.ts";
    const target = "services/api/src/assets/marker-license.txt";
    write(root, importer, "import license from \"@/assets/marker-license.txt?url\";\nvoid license;\n");
    write(root, target, "license text\n");
    const project = { path: "services/api/tsconfig.json", workspaceId: "api", options: {
      baseUrl: root, paths: { "@/*": ["services/api/src/*"] },
    }, fileNames: [path.join(root, importer)] };
    const { resolve } = resolver(root, config, [project]);

    expect(resolve({ path: importer, specifier: "@/assets/marker-license.txt?url", host: "browser" })).toMatchObject({
      status: "resolved", asset: true, assetQuery: "url", target, sourceTarget: null, toWorkspaceId: "api", via: "ts-paths",
    });
    expect(resolve({ path: importer, specifier: "@/assets/marker-license.txt?raw", host: "browser" })).toMatchObject({
      status: "resolved", asset: true, assetQuery: "raw", target, sourceTarget: null,
    });
    expect(resolve({ path: importer, specifier: "@/assets/marker-license.txt?url&no-inline", host: "browser" })).toMatchObject({
      status: "resolved", asset: true, assetQuery: "url&no-inline", target, sourceTarget: null,
    });
    expect(resolve({ path: importer, specifier: "@/assets/marker-license.txt?url&inline", host: "browser" })).toMatchObject({ status: "unknown" });
    expect(resolve({ path: importer, specifier: "@/assets/marker-license.txt?inline", host: "browser" })).toMatchObject({ status: "unknown" });
    expect(resolve({ path: importer, specifier: "@/assets/marker-license.txt#license", host: "browser" })).toMatchObject({ status: "unknown" });
  });

  it("skips inactive custom package conditions but leaves active custom conditions unknown", () => {
    const mapping = { "dev-source": "./src/index.js", default: "./dist/index.js" };
    expect(resolvePackageTarget(mapping, ".", ["node", "import"])).toMatchObject({
      status: "resolved", target: "./dist/index.js", conditions: ["default"],
    });
    expect(resolvePackageTarget(mapping, ".", ["dev-source", "node", "import"])).toMatchObject({ status: "unknown" });
  });
});
