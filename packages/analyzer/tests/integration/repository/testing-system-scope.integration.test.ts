/*
 * @scenario-id declared-testing-scope-and-diagnostic-metadata
 * @targets package:analyzer
 * @scenario Declared test ownership preserves legitimate local coverage and emits usable public diagnostics.
 * @flow Inventory selection, owner-relative classification, suite authority, and diagnostic formatting are exercised together.
 * @expect Scoped tests remain visible and TEST diagnostics retain their registry metadata, controls, and exceptions.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runTestingSystemVitestQuality } from "#src/features/analysis/infrastructure/eslint/testing-system-vitest.js";
import { classifyTestFile } from "#src/features/repository/infrastructure/observation/test-policy.js";
import { testingSuiteRunner, collectTestingInventory } from "#src/features/repository/infrastructure/observation/testing-system-inventory.js";
import { discoverWorkspaceInventory } from "#src/features/repository/infrastructure/observation/workspace-inventory.js";

const roots: string[] = [];
function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-testing-scope-"));
  roots.push(root);
  return root;
}
function write(root: string, filename: string, contents = "export {};\n") {
  const absolute = path.join(root, ...filename.split("/"));
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents);
  return absolute;
}
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function managedOwner() {
  return {
    owner: "technical:engine", root: "engine", sourceRoots: ["engine/src"], testRoot: "engine/tests",
    management: "managed", unitPaths: { orders: "src/modules/orders", billing: "src/modules/billing" },
  };
}

describe("shared testing scope", () => {
  it("keeps untracked owner sources and selected tests across broad provider ignores, while excluding payloads", () => {
    const root = makeRoot();
    const selected = "engine/tests/src/modules/orders/save.unit.test.ts";
    const discoveredPayload = "engine/tests/node_modules/fake/foreign.unit.test.ts";
    const discoveredIgnored = "outside/discovered.unit.test.ts";
    write(root, "engine/src/modules/orders/save.ts");
    write(root, "engine/src/env/settings.unit.test.ts", 'import { test } from "vitest"; test("ordinary env directory", () => {});\n');
    write(root, selected, 'import { test } from "vitest"; test("save", () => {});\n');
    write(root, "engine/tests/src/modules/billing/refund.unit.test.ts");
    write(root, discoveredPayload, 'import { test } from "vitest"; test("payload", () => {});\n');
    write(root, discoveredIgnored, 'import { test } from "vitest"; test("ignored", () => {});\n');
    write(root, "engine/release/archive.unit.test.ts", 'import { test } from "vitest"; test("release copy", () => {});\n');
    write(root, "engine/.venv/lib/python/site-packages/vendor/test_vendor.py");
    write(root, "engine/venv/pyvenv.cfg", "home = /usr/bin\n");
    const discoveredVirtualEnv = "engine/venv/tests/hidden.unit.test.ts";
    write(root, discoveredVirtualEnv, 'import { test } from "vitest"; test("venv payload", () => {});\n');
    write(root, "engine/.pytest_cache/v/cache/nodeids");
    write(root, "outside/ignored.unit.test.ts");
    write(root, "outside/pruned/large/report.unit.test.ts");
    write(root, ".cache/local.unit.test.ts", 'import { test } from "vitest"; test("cache is ordinary", () => {});\n');

    const owner = managedOwner();
    const suite = { id: "engine-vitest", owner: owner.owner, cwd: "engine", runner: "vitest",
      files: { include: ["engine/tests/**/*.test.ts"], exclude: ["engine/tests/disabled/**"] } };
    const inventory = collectTestingInventory({ root, owners: [owner], suites: [suite],
      discoveredFiles: [discoveredPayload, discoveredIgnored, discoveredVirtualEnv], ignorePatterns: ["engine/**", "outside/**"] });
    const byPath = (filename: string) => inventory.files.find((file) => file.path === filename);

    expect(byPath("engine/src/modules/orders/save.ts")).toMatchObject({ role: "production", sourceRoot: "engine/src" });
    expect(byPath("engine/src/env/settings.unit.test.ts")).toMatchObject({ role: "test", executable: true, runner: "vitest" });
    expect(byPath(selected)).toMatchObject({ role: "test", executable: true, runner: "vitest" });
    expect(byPath(selected)!.ignoredByConfiguration).toBeUndefined();
    expect(byPath("engine/tests/src/modules/billing/refund.unit.test.ts")).toBeDefined();
    expect(byPath("outside/ignored.unit.test.ts")).toBeUndefined();
    expect(byPath("outside/pruned/large/report.unit.test.ts")).toBeUndefined();
    expect(byPath("outside/pruned")).toMatchObject({ role: "ignored", roleOrigin: "excluded-directory" });
    expect(byPath(".cache/local.unit.test.ts")).toBeDefined();
    expect(byPath("engine/release/archive.unit.test.ts")).toBeUndefined();
    expect(byPath(discoveredPayload)).toMatchObject({ role: "vendor", runner: "vitest", discovered: true, discoveryConflict: true });
    expect(inventory.issues).toContainEqual(expect.objectContaining({ code: "payload-discovery-conflict", path: discoveredPayload, role: "vendor" }));
    expect(byPath(discoveredIgnored)).toMatchObject({ role: "ignored", ignoredByConfiguration: true, runner: "vitest", discovered: true, discoveryConflict: true });
    expect(inventory.issues).toContainEqual(expect.objectContaining({ code: "payload-discovery-conflict", path: discoveredIgnored, role: "ignored" }));
    expect(byPath("engine/.venv")).toMatchObject({ role: "vendor", roleOrigin: "excluded-directory" });
    expect(byPath("engine/venv")).toMatchObject({ role: "vendor", roleOrigin: "excluded-directory" });
    expect(byPath(discoveredVirtualEnv)).toMatchObject({ role: "vendor", runner: "vitest", discovered: true, discoveryConflict: true });
    expect(byPath("engine/.pytest_cache")).toMatchObject({ role: "generated", roleOrigin: "excluded-directory" });
  });

  it("keeps module ownership separate from suite assignment for tests outside the runner glob", () => {
    const root = makeRoot();
    const owner = managedOwner();
    const selected = "engine/tests/src/modules/orders/save.unit.test.ts";
    const outside = "engine/tests/src/modules/orders/restore.unit.test.ts";
    const external = "engine/tests/integration/orders.integration.test.ts";
    const suite = { id: "save-only", owner: owner.owner, cwd: "engine", runner: "vitest",
      files: { include: [selected], exclude: [] } };
    for (const file of [selected, outside, external]) write(root, file, 'import { test } from "vitest"; test("order", () => {});\n');
    const system = { apiVersion: "monoatlas.testing-system/v1", owners: [owner], suites: [suite] };
    const inventory = collectTestingInventory({ root, owners: system.owners, suites: system.suites });
    const row = (file: string) => inventory.files.find((item) => item.path === file);
    expect(row(selected)).toMatchObject({ owner: owner.owner, assignedSuites: [suite.id] });
    for (const file of [outside, external]) {
      expect(row(file)).toMatchObject({ owner: owner.owner, role: "test" });
      expect(row(file)?.assignedSuites).toBeUndefined();
    }
    const settings = { root, testingSystem: system };
    const classify = (file: string) => classifyTestFile(file, settings as typeof settings & Parameters<typeof classifyTestFile>[1], root);
    expect(classify(outside)).toMatchObject({ kind: "module", feature: { name: "orders" } });
    expect(classify(external)).toMatchObject({ kind: "external" });
  });

  it("uses only declared owner mirrors when testingSystem is available", () => {
    const root = makeRoot();
    const system = {
      apiVersion: "monoatlas.testing-system/v1",
      owners: [{ ...managedOwner(), testRoot: "engine/tests" }],
      suites: [],
    };
    const settings = {
      root,
      testingSystem: system,
      paths: { tests: "legacy-tests", features: "engine/src/modules" },
      testing: { roots: [{ path: "legacy-tests", ownership: "mirrored" }] },
    };
    const classify = (filename: string) => classifyTestFile(filename, settings as typeof settings & Parameters<typeof classifyTestFile>[1], root);

    expect(classify("engine/tests/src/modules/orders/save.unit.test.ts")).toMatchObject({
      kind: "module", feature: { name: "orders", root: path.join(root, "engine/src/modules/orders") },
    });
    expect(classify("engine/tests/src/modules/not-owned/private.unit.test.ts")).toMatchObject({ kind: "external" });
    expect(classify("engine/tests/integration/foreign.integration.test.ts")).toMatchObject({ kind: "external" });
    expect(classify("legacy-tests/src/orders/private.unit.test.ts")).toBeNull();
  });

  it("mirrors complete owner-relative unit paths for custom roots and respects nested owners", () => {
    const root = makeRoot();
    const parent = { owner: "application:server", root: "server", sourceRoots: ["server/src"],
      testRoot: "server/tests", management: "managed", unitPaths: { app: "src" } };
    const child = { owner: "package:child", root: "server/tests/modules/child", sourceRoots: ["server/tests/modules/child/app"],
      testRoot: "server/tests/modules/child/tests", management: "managed", unitPaths: { auth: "app/modules/auth" } };
    const system = { apiVersion: "monoatlas.testing-system/v1", owners: [parent, child], suites: [
      { id: "server-tests", owner: parent.owner, files: { include: ["server/tests/**/*.test.ts"], exclude: [] } },
      { id: "child-tests", owner: child.owner,
        files: { include: ["server/tests/modules/child/tests/**/*.test.ts"], exclude: [] } },
    ] };
    const settings = { root, testingSystem: system,
      testing: { roots: [{ path: "server/tests", ownership: "mirrored" }] },
      paths: { tests: "server/tests", features: "server/src/modules" } };

    expect(classifyTestFile("server/tests/src/service.unit.test.ts", settings as typeof settings & Parameters<typeof classifyTestFile>[1], root)).toMatchObject({
      kind: "module", feature: { name: "app", root: path.join(root, "server/src") },
    });
    expect(classifyTestFile("server/tests/modules/child/app/modules/auth/service.unit.test.ts", settings as typeof settings & Parameters<typeof classifyTestFile>[1], root)).toBeNull();
    expect(classifyTestFile("server/tests/modules/child/tests/app/modules/auth/service.unit.test.ts", settings as typeof settings & Parameters<typeof classifyTestFile>[1], root)).toMatchObject({
      kind: "module", feature: { name: "auth", root: path.join(root, "server/tests/modules/child/app/modules/auth") },
    });

    write(root, "server/tests/modules/child/app/modules/auth/service.unit.test.ts");
    const inventory = collectTestingInventory({ root, owners: [parent, child], suites: system.suites });
    expect(inventory.files.find(({ path: file }) => file === "server/tests/modules/child/app/modules/auth/service.unit.test.ts"))
      .toMatchObject({ owner: child.owner, sourceRoot: "server/tests/modules/child/app", testRoot: null });
  });

  it("does not let unmanaged owner roots override configured ignores", () => {
    const root = makeRoot();
    write(root, "engine/src/modules/orders/save.ts");
    const owner = { ...managedOwner(), management: "unmanaged" };
    const inventory = collectTestingInventory({ root, owners: [owner], ignorePatterns: ["engine/**"] });

    expect(inventory.files.find(({ path: file }) => file === "engine/src/modules/orders/save.ts")).toBeUndefined();
    expect(inventory.files.find(({ path: file }) => file === "engine")).toMatchObject({
      role: "ignored", roleOrigin: "excluded-directory",
    });
  });

  it("rejects explicit paths outside the repository and files below symlink parents", () => {
    const root = makeRoot();
    const outside = makeRoot();
    write(outside, "escaped.unit.test.ts", 'import { test } from "vitest"; test("outside", () => {});\n');
    fs.symlinkSync(outside, path.join(root, "linked"), "dir");

    const lexical = collectTestingInventory({ root,
      discoveredFiles: ["../discovered.unit.test.ts"], assignedTestFiles: ["../assigned.unit.test.ts"],
      filePaths: ["../inventory.unit.test.ts"] });
    expect(lexical.issues).toContainEqual(expect.objectContaining({ code: "discovery-outside-repository" }));
    expect(lexical.issues).toContainEqual(expect.objectContaining({ code: "assignment-outside-repository" }));
    expect(lexical.issues).toContainEqual(expect.objectContaining({ code: "inventory-path-outside-repository" }));

    const linked = collectTestingInventory({ root, discoveredFiles: ["linked/escaped.unit.test.ts"],
      filePaths: ["linked/escaped.unit.test.ts"] });
    expect(linked.files.some(({ path: filename }) => filename === "linked/escaped.unit.test.ts")).toBe(false);
    expect(linked.issues).toContainEqual(expect.objectContaining({
      code: "symbolic-link-parent", path: "linked/escaped.unit.test.ts", parent: "linked",
    }));
  });

  it("reports broad suite selectors at vendor boundaries without inventorying vendor files", () => {
    const root = makeRoot();
    write(root, "node_modules/large-package/hidden.unit.test.js", 'import { test } from "vitest"; test("hidden", () => {});\n');
    const owner = managedOwner();
    const suite = { id: "all-tests", owner: owner.owner, cwd: ".", runner: "vitest",
      files: { include: ["**/*.test.js"], exclude: [] } };
    const inventory = collectTestingInventory({ root, owners: [owner], suites: [suite] });

    expect(inventory.files.some(({ path: filename }) => filename.startsWith("node_modules/large-package/"))).toBe(false);
    expect(inventory.issues).toContainEqual(expect.objectContaining({
      code: "inventory-boundary-selector", path: "node_modules", role: "vendor", source: "suite-declaration",
    }));
  });

  it("checks payload filenames, glob depth and per-suite excludes at inventory boundaries", () => {
    const root = makeRoot();
    const ownTest = "tests/local.unit.test.js";
    const cache = "tests/__pycache__";
    const cachedTest = `${cache}/nested/copied.unit.test.js`;
    write(root, ownTest);
    write(root, `${cache}/file.cpython-324.pyc`);
    const suite = (id: string, include: string, exclude: string[] = []) => ({ id, cwd: ".", files: { include: [include], exclude } });
    const flat = suite("flat", "tests/*.unit.test.js");
    const all = suite("all", "tests/**/*.js");
    const excluded = suite("excluded", "tests/**/*.js", [`${cache}/**`]);
    const inventory = (...suites: ReturnType<typeof suite>[]) => collectTestingInventory({ root, suites });

    expect(inventory(all).issues).toEqual([]);
    write(root, cachedTest);
    expect(inventory(flat).issues).toEqual([]);
    expect(inventory(excluded).issues).toEqual([]);
    const selected = inventory(flat, excluded, all);
    expect(selected.issues).toEqual([{ code: "inventory-boundary-selector", path: cache,
      role: "generated", source: "suite-declaration" }]);
    expect(selected.files.find(({ path: file }) => file === ownTest)).toMatchObject({
      candidate: true, executable: true, assignedSuites: ["all", "excluded", "flat"],
    });
    expect(selected.files.some(({ path: file }) => file === cachedTest)).toBe(false);

    const discovered = collectTestingInventory({ root, suites: [excluded], discoveredFiles: [cachedTest] });
    expect(discovered.issues).toEqual([{ code: "payload-discovery-conflict", path: cachedTest,
      role: "generated", source: "runner-discovery" }]);
    expect(discovered.files.find(({ path: file }) => file === cachedTest)).toMatchObject({
      role: "generated", executable: false, discoveryConflict: true,
    });
  });

  it("treats declared suite runners as authoritative for Vitest file quality", async () => {
    const root = makeRoot();
    const nodeSelectedByVitest = "tests/node-selected.unit.test.ts";
    const vitestSibling = "tests/vitest-sibling.unit.test.ts";
    const nodeOnly = "tests/node-only.unit.test.ts";
    const legacyOnly = "legacy-tests/legacy.unit.test.ts";
    write(root, nodeSelectedByVitest, 'import { test } from "node:test"; test("node", () => {});\n');
    write(root, vitestSibling, 'import { test, expect } from "vitest"; test("vitest", () => expect(1).toBe(1));\n');
    write(root, nodeOnly, 'import { test } from "node:test"; test("node", () => {});\n');
    write(root, legacyOnly, 'import { test } from "vitest"; test("legacy", () => {});\n');
    const owner = { owner: "technical:engine", root: ".", sourceRoots: ["src"], testRoot: "tests",
      management: "managed", unitPaths: {} };
    const selectedSuite = (id: string, runner: string, filename: string) => ({ id, owner: owner.owner, runner, runnerVersion: runner === "node-test" ? "24.22.1" : "4.1.12",
      bridgeVersion: null, files: { include: [filename], exclude: [] } });
    const system = { apiVersion: "monoatlas.testing-system/v1", owners: [owner], suites: [
      selectedSuite("vitest-selected", "vitest", nodeSelectedByVitest),
      selectedSuite("vitest-sibling", "vitest", vitestSibling),
      selectedSuite("node-only", "node-test", nodeOnly),
    ] };
    const inventory = { files: [
      { path: nodeSelectedByVitest, owner: owner.owner, executable: true, candidate: true, runner: "node-test", language: "javascript" },
      { path: vitestSibling, owner: owner.owner, executable: true, candidate: true, runner: "vitest", language: "javascript" },
      { path: nodeOnly, owner: owner.owner, executable: true, candidate: true, runner: "node-test", language: "javascript" },
      { path: legacyOnly, owner: owner.owner, executable: true, candidate: true, runner: "vitest", language: "javascript" },
    ] };
    const config = {
      testingSystem: system,
      model: { applications: [] },
      tooling: { rules: {}, testing: { roots: [{ path: "legacy-tests", ownership: "mirrored" }] } },
    };
    const result = await runTestingSystemVitestQuality({ root,
      config: config as typeof config & Parameters<typeof runTestingSystemVitestQuality>[0]["config"], inventory });

    expect(result.capability.owners).toEqual([{ owner: owner.owner, status: "observed",
      files: [nodeSelectedByVitest, vitestSibling], suites: ["vitest-selected", "vitest-sibling"] }]);
    expect(result.records.length).toBeGreaterThan(0);
    expect(result.capability.owners.flatMap(({ files }) => files)).not.toContain(nodeOnly);
    expect(result.capability.owners.flatMap(({ files }) => files)).not.toContain(legacyOnly);
  });

  it("does not treat a manifest-null technical root's auxiliary package file as npm ownership", () => {
    const root = makeRoot();
    write(root, "package.json", '{"name":"auxiliary-helper","workspaces":["ignored/*"]}\n');
    write(root, "helper/package.json", '{"name":"nested-helper"}\n');
    const config = {
      workspaces: { tools: { root: ".", manifest: null } },
      model: {
        applications: [], packages: [], unmanaged: [],
        technical: [{ id: "tools", workspaceId: "tools", language: "python", owner: { kind: "technical", workspaceId: "tools" } }],
        workspaces: { tools: { root: "." } },
      },
      tooling: { ignores: [] },
    };
    const inventory = discoverWorkspaceInventory({ root, config: config as typeof config & Parameters<typeof discoverWorkspaceInventory>[0]["config"] });

    expect(inventory.manager).toMatchObject({ name: "none", declaration: null });
    expect(inventory.nodes.map(({ workspaceId }) => workspaceId)).toEqual(["tools"]);
    expect(inventory.nodes.find(({ workspaceId }) => workspaceId === "tools")).toMatchObject({ manifestPath: null, manifest: {}, technical: true });
    expect(inventory.issues).not.toContainEqual(expect.objectContaining({ field: "package.json", code: "manifest-error" }));
    expect(inventory.issues).toContainEqual(expect.objectContaining({ field: "helper/package.json", code: "nested-manifest" }));
    expect(testingSuiteRunner({ runner: "external", runnerVersion: "vitest/4.1.12", bridgeVersion: "monoatlas.test-bridge/v1" })).toBe("vitest");
    expect(testingSuiteRunner({ runner: "external", runnerVersion: "custom/4.1.12", bridgeVersion: "monoatlas.test-bridge/v1" })).toBeNull();
  });

  it("keeps an auxiliary manifest inside a technical workspace out of the npm workspace inventory", () => {
    const root = makeRoot();
    write(root, "package.json", '{"name":"tooling-root","packageManager":"npm@10.0.0","workspaces":[]}\n');
    write(root, "desktop/package.json", '{"name":"desktop-helper"}\n');
    write(root, "desktop/nested/package.json", '{"name":"nested-install"}\n');
    const config = {
      workspaces: { desktop: { root: "desktop", manifest: null } },
      model: {
        applications: [], packages: [], unmanaged: [],
        technical: [{ id: "desktop", workspaceId: "desktop", language: "csharp", owner: { kind: "technical", workspaceId: "desktop" } }],
        workspaces: { desktop: { root: "desktop" } },
      },
      tooling: { ignores: [] },
    };
    const inventory = discoverWorkspaceInventory({ root, config: config as typeof config & Parameters<typeof discoverWorkspaceInventory>[0]["config"] });

    expect(inventory.manager).toMatchObject({ name: "npm", declaration: "npm@10.0.0" });
    expect(inventory.issues).not.toContainEqual(expect.objectContaining({ field: "desktop/package.json" }));
    expect(inventory.issues).toContainEqual(expect.objectContaining({ field: "desktop/nested/package.json", code: "nested-manifest" }));
  });
});
