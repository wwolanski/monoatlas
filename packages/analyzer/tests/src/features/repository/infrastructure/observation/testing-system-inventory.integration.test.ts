/*
 * @scenario-id inventory-classifies-real-files
 * @targets package:analyzer#responsibility:src/features/repository/infrastructure/observation
 * @scenario The repository inventory separates executable tests from payload and support files.
 * @flow Temporary owner files pass through discovery, parser classification, and filesystem inventory.
 * @expect Executable candidates, fixture payload, polyglot metadata, case collisions, and links have distinct facts.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { evaluateTestingSystemFile } from "#src/features/architecture/domain/testing-system.js";
import { collectTestingInventory } from "#src/features/repository/composition/operations/typescript-observations.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import { analyzeTestQuality } from "#src/features/testing/infrastructure/repository/testing-quality.js";
import { checkTestingSystem } from "#src/features/testing/infrastructure/repository/testing-system.js";

const roots: string[] = [];
function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-testing-inventory-"));
  roots.push(root);
  return root;
}
function write(root: string, file: string, contents: string) {
  const target = path.join(root, ...file.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("real repository test inventory", () => {
  it("recognizes runner tests without treating shadowed calls, comments, or strings as tests", () => {
    const root = makeRoot();
    const source = "apps/shop/src/cart";
    write(root, `${source}/actual.js`, "import { test as check } from 'vitest'; check('a test', () => {});");
    write(root, `${source}/namespace.js`, "import * as runner from 'node:test'; runner.test('a test', () => {});");
    write(root, `${source}/shadow.js`, "import { test } from 'vitest'; function helper(test) { test('utility', () => {}); }");
    write(root, `${source}/text.js`, "import { test } from 'vitest'; // test('comment', () => {});\nconst text = \"test('string', () => {})\";");
    write(root, `${source}/required-default.cjs`, "const test = require('node:test'); test('default require', () => {});");
    write(root, `${source}/required-named.cjs`, "const { test: nodeCase } = require('node:test'); nodeCase('named require', () => {});");
    write(root, `${source}/required-namespace.cjs`, "const nodeTest = require('node:test'); nodeTest.test('namespace require', () => {});");
    write(root, `${source}/required-esm-default.mjs`, "import test from 'node:test'; test('ESM default import', () => {});");
    write(root, `${source}/required-shadow.cjs`, "const { test } = require('node:test'); function helper(test) { test('shadowed function parameter', () => {}); }");
    write(root, `${source}/required-shadowed-require.cjs`, "function helper(require) { const { test } = require('node:test'); test('shadowed require', () => {}); }");
    const supportTest = "apps/shop/tests/support/fixture-parser.unit.test.ts";
    const supportHelper = "apps/shop/tests/support/fixture-parser.js";
    const ordinarySupport = "apps/shop/tests/support/setup.js";
    const e2eHelper = "apps/shop/tests/e2e/helpers.ts";
    const builtTest = "apps/shop/dist/tests/integration/compiled.integration.test.js";
    const sourceDist = "apps/shop/src/dist/runtime.js";
    write(root, supportTest, "// explicitly registered test helper");
    write(root, supportHelper, "import { test } from 'vitest'; export function registerHelperCases() { test('helper behavior', () => {}); }");
    const supportOrphan = "apps/shop/tests/support/orphan.js";
    const supportDescribe = "apps/shop/tests/support/orphan-suite.js";
    write(root, supportOrphan, "import { test } from 'vitest'; test('orphan case', () => {});");
    write(root, supportDescribe, "import { describe, it } from 'vitest'; describe('orphan suite', () => { it('case', () => {}); });");
    write(root, ordinarySupport, "export const helper = true;");
    write(root, e2eHelper, "import { expect } from '@playwright/test'; export const check = expect;");
    write(root, builtTest, "import { test } from 'vitest'; test('compiled copy', () => {});");
    write(root, sourceDist, "export const validProductionModule = true;");
    const inventory = collectTestingInventory({ root,
      owners: [{ id: "application:shop", root: "apps/shop", sourceRoots: ["src"], testRoot: "tests" }],
      assignedTestFiles: [supportTest, builtTest] });
    const byName = (name: string) => inventory.files.find(({ path: file }) => file.endsWith(`/${name}`));
    expect(byName("actual.js")).toMatchObject({ role: "test", executable: true, runner: "vitest", recognition: "recognized-api" });
    expect(byName("namespace.js")).toMatchObject({ role: "test", executable: true, runner: "node-test", recognition: "recognized-api" });
    expect(byName("shadow.js")).toMatchObject({ role: "production", executable: false, candidate: false });
    expect(byName("text.js")).toMatchObject({ role: "production", executable: false, candidate: false });
    expect(byName("required-default.cjs")).toMatchObject({ role: "test", executable: true, candidate: true, runner: "node-test" });
    expect(byName("required-named.cjs")).toMatchObject({ role: "test", executable: true, candidate: true, runner: "node-test" });
    expect(byName("required-namespace.cjs")).toMatchObject({ role: "test", executable: true, candidate: true, runner: "node-test" });
    expect(byName("required-esm-default.mjs")).toMatchObject({ role: "test", executable: true, candidate: true, runner: "node-test" });
    expect(byName("required-shadow.cjs")).toMatchObject({ role: "production", executable: false, candidate: false });
    expect(byName("required-shadowed-require.cjs")).toMatchObject({ role: "production", executable: false, candidate: false });
    expect(inventory.files.find(({ path: file }) => file === supportTest)).toMatchObject({ role: "test", executable: true, roleOrigin: "assigned-support-test" });
    expect(inventory.files.find(({ path: file }) => file === supportHelper)).toMatchObject({
      role: "support", executable: false, candidate: false, runner: "vitest", recognition: "deferred-registration",
    });
    expect(inventory.files.find(({ path: file }) => file === supportOrphan)).toMatchObject({ role: "test", executable: true, candidate: true, roleOrigin: "runner-api" });
    expect(inventory.files.find(({ path: file }) => file === supportDescribe)).toMatchObject({ role: "test", executable: true, candidate: true, roleOrigin: "runner-api" });
    expect(inventory.files.find(({ path: file }) => file === ordinarySupport)).toMatchObject({ role: "support", executable: false });
    expect(inventory.files.find(({ path: file }) => file === e2eHelper)).toMatchObject({ role: "support", roleOrigin: "test-root", executable: false });
    expect(inventory.files.find(({ path: file }) => file === builtTest)).toMatchObject({
      role: "generated", executable: false, candidate: false, discoveryConflict: true,
    });
    expect(inventory.files.find(({ path: file }) => file === sourceDist)).toMatchObject({ role: "production", executable: false, candidate: false });

    const discovered = collectTestingInventory({ root,
      owners: [{ id: "application:shop", root: "apps/shop", sourceRoots: ["src"], testRoot: "tests" }],
      discoveredFiles: [supportHelper] });
    expect(discovered.files.find(({ path: file }) => file === supportHelper)).toMatchObject({
      role: "test", executable: true, candidate: true, roleOrigin: "runner-discovery",
    });
  });

  it("keeps declared support modules in production while recognizing test support", () => {
    const root = makeRoot();
    const production = "apps/api/src/modules/support/service.ts";
    const control = "apps/api/src/modules/service-desk/service.ts";
    const helper = "apps/api/src/tests/support/service.ts";
    const assigned = "apps/api/src/modules/support/service.unit.test.ts";
    const discovered = "apps/api/src/modules/support/runner-case.ts";
    const registered = "apps/api/src/modules/support/registered.ts";
    const legacy = "legacy/support/service.ts";
    for (const file of [production, control, helper, assigned, discovered, legacy]) {
      write(root, file, "export const value = true;");
    }
    write(root, registered, "import { test } from 'node:test'; test('case', () => {});");
    const owner = { owner: "application:api", root: "apps/api", sourceRoots: ["src"], testRoot: "src/tests", management: "managed" };
    const inventory = collectTestingInventory({ root, owners: [owner],
      assignedTestFiles: [assigned], discoveredFiles: [discovered] });
    const file = (name: string) => inventory.files.find(({ path }) => path === name);
    const productionFacts = { role: "production", owner: "application:api", sourceRoot: "apps/api/src", candidate: false, executable: false };
    expect(file(production)).toMatchObject(productionFacts);
    expect(file(control)).toMatchObject(productionFacts);
    expect(file(helper)).toMatchObject({ role: "support", testRoot: "apps/api/src/tests", executable: false });
    expect(file(assigned)).toMatchObject({ role: "test", roleOrigin: "assigned-support-test", executable: true });
    expect(file(discovered)).toMatchObject({ role: "test", roleOrigin: "runner-discovery", executable: true });
    expect(file(registered)).toMatchObject({ role: "test", roleOrigin: "runner-api", executable: true });
    expect(file(legacy)).toMatchObject({ role: "support", roleOrigin: "path-segment", executable: false });
  });

  it("retains the shared repository selection summary with test inventory facts", () => {
    const root = makeRoot();
    const observed = observeRepositorySelection(root).summary;
    const selection = { ...observed, status: "unavailable" as const, digest: "selection-state", membershipDigest: "membership-state",
      ruleFiles: ["/repo/.gitignore"], indexPaths: ["/repo/apps/shop/src/cart.ts"], limitations: ["Git membership could not be read."],
      counts: { files: 1, directories: 1, excludedFiles: 0, excludedDirectories: 0 } };
    const inventory = collectTestingInventory({ root, selectionSummary: selection });
    expect(inventory.selection).toEqual(selection);
  });

  it("filters automatic paths by Git selection while retaining exact declarations and runner discoveries", () => {
    const root = makeRoot();
    write(root, ".gitignore", "private/\n");
    const visible = "src/visible.unit.test.js";
    const ignored = "private/automatic.unit.test.js";
    const declared = "private/declared.unit.test.js";
    const discovered = "private/discovered.unit.test.js";
    for (const file of [visible, ignored, declared, discovered]) write(root, file, "import { test } from 'node:test'; test('case', () => {});");
    const selection = observeRepositorySelection(root);
    const owner = { owner: "package:app", root: ".", sourceRoots: ["src"], testRoot: "tests", management: "managed" };
    const automatic = collectTestingInventory({ root, owners: [owner], filePaths: [visible, ignored], selection });
    expect(automatic.files.map(({ path }) => path)).toContain(visible);
    expect(automatic.files.map(({ path }) => path)).not.toContain(ignored);
    const disabled = collectTestingInventory({ root, owners: [owner], filePaths: [visible, ignored],
      selection: observeRepositorySelection(root, { respectGitignore: false }) });
    expect(disabled.files.map(({ path }) => path)).toContain(ignored);

    const explicit = collectTestingInventory({ root, owners: [owner], filePaths: [visible, ignored], selection,
      assignedTestFiles: [declared], discoveredFiles: [discovered] });
    expect(explicit.files.find(({ path }) => path === declared)).toMatchObject({ executable: true });
    expect(explicit.files.find(({ path }) => path === discovered)).toMatchObject({ executable: true, discovered: true });
    expect(explicit.files.map(({ path }) => path)).not.toContain(ignored);

    const literalSuite = collectTestingInventory({ root, owners: [owner], suites: [{ id: "declared", owner: owner.owner, cwd: ".",
      files: { include: [declared], exclude: [] } }], selection });
    expect(literalSuite.files.map(({ path }) => path)).toContain(declared);
  });

  it("recognizes Playwright APIs exported through statically proven local fixtures", () => {
    const root = makeRoot();
    const cacheDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-testing-facts-"));
    roots.push(cacheDirectory);
    const fixture = "apps/shop/tests/support/workflow-server.ts";
    const reexport = "apps/shop/tests/support/e2e.js";
    const direct = "apps/shop/tests/e2e/direct.e2e.test.ts";
    const chained = "apps/shop/tests/e2e/chained.e2e.test.ts";
    const opaque = "apps/shop/tests/e2e/opaque.e2e.test.ts";
    write(root, fixture, "import { test as base, expect } from '@playwright/test'; export const test = base.extend({}); export { expect };");
    write(root, reexport, "export { test as workflowTest, expect as check } from './workflow-server.js';");
    write(root, direct, "import { test } from '../support/workflow-server.js'; test('direct fixture', async () => {});");
    const chainedSource = `import { workflowTest as test, check } from '../support/e2e.js';
      test('re-exported fixture', async ({ page }) => { check(page.locator('main')).toBeVisible(); });`;
    write(root, chained, chainedSource);
    write(root, opaque, "const resolveRunner = () => import('@playwright/test'); export const test = resolveRunner();");

    const inventory = collectTestingInventory({ root,
      owners: [{ owner: "application:shop", root: "apps/shop", sourceRoots: ["src"], testRoot: "tests" }],
      assignedTestFiles: [direct, chained, opaque], cacheDirectory });
    const file = (name: string) => inventory.files.find(({ path: entry }) => entry === name);
    expect(file(direct)).toMatchObject({ runner: "playwright", recognition: "recognized-api", executable: true });
    expect(file(chained)).toMatchObject({ runner: "playwright", recognition: "recognized-api", executable: true });
    expect(file(opaque)).not.toHaveProperty("runner");
    const quality = analyzeTestQuality({ source: chainedSource, runner: "playwright", file: chained, root });
    expect(quality.tests.staticallyRecognized).toBe(1);
    expect(quality.diagnostics).toEqual([expect.objectContaining({ ruleId: "TEST-035" })]);

    write(root, fixture, "export const test = globalThis.resolveTestRunner();");
    const afterFixtureChange = collectTestingInventory({ root,
      owners: [{ owner: "application:shop", root: "apps/shop", sourceRoots: ["src"], testRoot: "tests" }],
      assignedTestFiles: [direct, chained], cacheDirectory });
    expect(afterFixtureChange.files.find(({ path: entry }) => entry === direct)).not.toHaveProperty("runner");
    expect(afterFixtureChange.files.find(({ path: entry }) => entry === chained)).not.toHaveProperty("runner");
    expect(analyzeTestQuality({ source: chainedSource, runner: "playwright", file: chained, root }).tests.staticallyRecognized).toBe(0);
  });

  it("reports unassigned top-level test registrations in support while ignoring deferred helpers and owner build output", () => {
    const root = makeRoot();
    write(root, "apps/shop/src/dist/runtime.js", "export const runtime = true;");
    write(root, "apps/shop/tests/support/orphan.js", "import { test } from 'vitest'; test('orphan case', () => {});");
    write(root, "apps/shop/tests/support/orphan-suite.js", "import { describe, it } from 'vitest'; describe('orphan suite', () => { it('case', () => {}); });");
    write(root, "apps/shop/tests/support/notes-repository-contract.js", "import { test } from 'vitest'; export function registerNotesRepositoryContract() { test('repository contract', () => {}); }");
    write(root, "apps/shop/dist/tests/integration/compiled.integration.test.js", "import { test } from 'vitest'; test('compiled test', () => {});");
    write(root, "apps/shop/src/orphan.cjs", "const test = require('node:test'); test('misnamed production test', () => {});");
    const config = {
      model: {
        apiVersion: "monoatlas.repository-model/v1",
        workspaces: { shop: { root: "apps/shop" } },
        applications: [{ id: "shop", workspaceId: "shop", root: "apps/shop", units: [] }],
        packages: [], technical: [],
      },
      tooling: { rules: {} },
      testingSystem: {
        apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
        owners: [{ owner: "application:shop", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null }],
        suites: [{ id: "shop-tests", owner: "application:shop", kind: "unit", runner: "vitest", runnerVersion: "5.1.2",
          bridgeVersion: null, cwd: "apps/shop", config: null, command: null, retryPolicy: { retries: 0 }, requiredCapabilities: ["inventory"],
          files: { include: ["apps/shop/tests/**/*.unit.test.ts"], exclude: [] }, timeoutMs: 30000, environment: "node",
          participants: [], variants: [{ id: "default", required: true, project: null, platform: "any", shards: ["all"] }], prerequisites: [],
          coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] } }],
        gates: [], requirements: [], quarantine: [], deviations: [],
      },
    };

    const result = checkTestingSystem({ root, config });
    expect([...new Set(result.diagnostics.filter(({ ruleId }) => ruleId === "TEST-026").map(({ location }) => location!.file))].sort())
      .toEqual(["apps/shop/src/orphan.cjs", "apps/shop/tests/support/orphan-suite.js", "apps/shop/tests/support/orphan.js"]);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      ruleId: "TEST-005", location: { file: "apps/shop/src/orphan.cjs" },
    }));
  });

  it("keeps an invalid suffix visible and preserves its scenario header for suite-level integration", () => {
    const root = makeRoot();
    const file = "apps/shop/tests/integration/checkout.spec.ts";
    write(root, file, "/*\n * @scenario-id checkout-flow\n * @targets application:shop\n * @scenario Customer completes checkout.\n * @flow Cart to order confirmation.\n * @expect An order confirmation is shown.\n */\nimport { test } from 'vitest'; test('checkout', () => {});");
    const inventory = collectTestingInventory({ root,
      owners: [{ id: "application:shop", root: "apps/shop", sourceRoots: ["src"], testRoot: "tests" }],
      assignedTestFiles: [file] });
    const scenario = inventory.files.find(({ path: entry }) => entry === file)!;
    expect(scenario).toMatchObject({ candidate: true, executable: true, level: null, runner: "vitest", owner: "application:shop" });
    expect(scenario.scenario!.facts).toMatchObject({ headerCount: 1, positionValid: true, syntaxValid: true, declared: { scenarioId: true, targets: true, scenario: true, flow: true, expectation: true } });
    const system: Parameters<typeof evaluateTestingSystemFile>[0] = {
      apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [{ owner: "application:shop", ownerKind: "application", root: "apps/shop",
        sourceRoots: ["apps/shop/src"], testRoot: "apps/shop/tests", units: [], unitPaths: {}, management: "managed", reason: null }],
      requirements: [], suites: [], gates: [], quarantine: [], deviations: [],
    };
    const suiteScoped = { ...scenario, level: "integration", targets: scenario.scenario!.facts.targetRefs } as Parameters<typeof evaluateTestingSystemFile>[1];
    const headerPresence = evaluateTestingSystemFile(system, suiteScoped, { allFiles: [suiteScoped] }).find(({ ruleId }) => ruleId === "TEST-013");
    expect(headerPresence!.status).toBe("passed");
  });

  it("surfaces files selected by declared suite globs even before runner discovery", () => {
    const root = makeRoot();
    write(root, "apps/shop/tests/src/cart/behavior.js", "export const helper = true;\n");
    write(root, "apps/shop/tests/support/parser.unit.test.js", "// selected helper test\n");
    write(root, "apps/shop/tests/src/cart/fixtures/payload.js", "export const payload = true;\n");
    const inventory = collectTestingInventory({ root,
      owners: [{ id: "application:shop", root: "apps/shop", sourceRoots: ["src"], testRoot: "tests" }],
      suites: [{ id: "cart-unit", owner: "application:shop", kind: "unit", cwd: "apps/shop",
        files: { include: ["apps/shop/tests/src/**/*.js", "apps/shop/tests/support/*.unit.test.js"], exclude: ["apps/shop/tests/src/**/fixtures/**"] } }] });
    expect(inventory.files.find(({ path: file }) => file.endsWith("/behavior.js"))).toMatchObject({
      role: "unclassified-candidate", candidate: true, executable: true, recognition: "suite-selector", assignedSuites: ["cart-unit"],
    });
    expect(inventory.files.find(({ path: file }) => file.endsWith("/parser.unit.test.js"))).toMatchObject({
      role: "test", executable: true, roleOrigin: "assigned-support-test", assignedSuites: ["cart-unit"],
    });
    expect(inventory.files.find(({ path: file }) => file.endsWith("/payload.js"))).toMatchObject({
      role: "fixture", executable: false,
    });
    expect(inventory.files.find(({ path: file }) => file.endsWith("/payload.js"))!.assignedSuites ?? []).not.toContain("cart-unit");
  });

  it("keeps source directories named tests and setup hooks out of executable candidates", () => {
    const root = makeRoot();
    const production = "packages/analyzer/src/features/rules/domain/registry/tests/client-testing.js";
    const webSetup = "apps/web/tests/setup.ts";
    const scratchSetup = "tmp/runner/setup.ts";
    const repositoryScript = "scripts/acceptance/release.mjs";
    write(root, production, "export const registryRule = true;\n");
    write(root, webSetup, "import { afterEach } from 'vitest'; afterEach(() => {});\n");
    write(root, scratchSetup, "import { afterEach } from 'vitest'; afterEach(() => {});\n");
    write(root, repositoryScript, "export const release = true;\n");
    const inventory = collectTestingInventory({ root, owners: [
      { owner: "package:analyzer", root: "packages/analyzer", sourceRoots: ["packages/analyzer/src"], testRoot: "packages/analyzer/tests" },
      { owner: "application:web", root: "apps/web", sourceRoots: ["apps/web/src"], testRoot: "apps/web/tests" },
      { owner: "repository", root: ".", sourceRoots: ["scripts"], testRoot: "tests" },
    ] });
    const byPath = (file: string) => inventory.files.find((entry) => entry.path === file);
    expect(byPath(production)).toMatchObject({ role: "production", executable: false, candidate: false,
      owner: "package:analyzer", sourceRoot: "packages/analyzer/src", testRoot: null });
    expect(byPath(webSetup)).toMatchObject({ role: "setup", executable: false, candidate: false,
      owner: "application:web", testRoot: "apps/web/tests" });
    expect(byPath(scratchSetup)).toMatchObject({ role: "production", executable: false, candidate: false });
    expect(byPath(repositoryScript)).toMatchObject({ role: "production", executable: false, candidate: false,
      owner: "repository", sourceRoot: "scripts" });
  });

  it("reads Python and C# scenario headers from filesystem candidates while exposing AST limits", () => {
    const root = makeRoot();
    write(root, "apps/desktop/tests/integration/test_reader.py", "# @scenario-id python-reader\n# @targets technical:desktop\n# @scenario Reads a document.\n# @flow Bytes to parser.\n# @expect Text is returned.\ndef test_reader(): pass\n");
    write(root, "apps/desktop/tests/integration/ReaderTests.cs", "/// @scenario-id csharp-reader\n/// @targets technical:desktop\n/// @scenario Reads a document.\n/// @flow Bytes to parser.\n/// @expect Text is returned.\npublic void Read() {}\n");
    const inventory = collectTestingInventory({ root,
      owners: [{ id: "technical:desktop", root: "apps/desktop", sourceRoots: ["src"], testRoot: "tests" }] });
    const python = inventory.files.find(({ path: file }) => file.endsWith("test_reader.py"));
    const csharp = inventory.files.find(({ path: file }) => file.endsWith("ReaderTests.cs"));
    expect(python).toMatchObject({ role: "test", executable: true, language: "python", scenario: { facts: { headerCount: 1, syntaxValid: true } } });
    expect(csharp).toMatchObject({ role: "test", executable: true, language: "csharp", scenario: { facts: { headerCount: 1, syntaxValid: true } } });
    expect(inventory.capabilities.pythonAst.status).toBe("unavailable");
    expect(inventory.capabilities.csharpAst.status).toBe("unavailable");
  });

  it("keeps fixture repository test helpers as payload despite names and discovery", () => {
    const root = makeRoot();
    const fixture = "apps/shop/tests/fixtures/repository/__tests__/helper.js";
    write(root, fixture, "import { test } from 'vitest'; test('historical fixture test', () => {});");
    const inventory = collectTestingInventory({ root,
      owners: [{ id: "application:shop", root: "apps/shop", sourceRoots: ["src"], testRoot: "tests" }],
      discoveredFiles: [fixture] });
    const payload = inventory.files.find(({ path: file }) => file === fixture);
    expect(payload).toMatchObject({ role: "fixture", candidate: true, executable: false, discoveryConflict: true });
    expect(inventory.issues).toContainEqual(expect.objectContaining({ code: "payload-discovery-conflict", path: fixture }));
  });

  it("reports case collisions and refuses to follow filesystem links", () => {
    const root = makeRoot();
    write(root, "src/a.ts", "export {};");
    write(root, "src/A.ts", "export {};");
    try { fs.symlinkSync(path.join(root, "src"), path.join(root, "linked"), "dir"); }
    catch { return; }
    const inventory = collectTestingInventory({ root });
    expect(inventory.issues.map(({ code }) => code)).toContain("symbolic-link");
    expect(inventory.issues.map(({ code }) => code)).toContain("case-collision");
    expect(inventory.files.some(({ path: file }) => file.startsWith("linked/"))).toBe(false);
  });

  it("rejects a declared executable selector overlapping fixture payload before runner discovery", () => {
    const root = makeRoot();
    const file = "apps/shop/tests/fixtures/history.unit.test.js";
    write(root, file, "import { test } from 'vitest'; test('fixture payload', () => {});\n");
    const inventory = collectTestingInventory({ root,
      owners: [{ owner: "application:shop", root: "apps/shop", sourceRoots: ["src"], testRoot: "tests" }],
      suites: [{ id: "shop-unit", owner: "application:shop", kind: "unit", cwd: "apps/shop",
        files: { include: ["apps/shop/tests/**/*.unit.test.js"], exclude: [] } }] });
    expect(inventory.files.find(({ path: candidate }) => candidate === file)).toMatchObject({
      role: "fixture", executable: false, discoveryConflict: true,
    });
    expect(inventory.issues).toContainEqual({ code: "payload-discovery-conflict", path: file, role: "fixture", source: "suite-declaration" });
  });
});
