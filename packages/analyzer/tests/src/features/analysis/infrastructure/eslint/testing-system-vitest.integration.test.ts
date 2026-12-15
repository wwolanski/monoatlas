/*
 * @scenario-id vitest-assertion-helper-routing
 * @targets package:analyzer#responsibility:src/features/analysis/infrastructure/eslint
 * @scenario Verified assertion helpers avoid false missing-assertion findings, while invalid wrappers and excess expect arguments remain diagnosed.
 * @flow Test source and one directly imported helper are parsed without execution, then per-file Vitest rules produce registry diagnostics.
 * @expect Only helpers with a genuine Vitest matcher call satisfy the test; expect accepts an actual value and message, but not a third argument.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runTestingSystemVitestQuality } from "#src/features/analysis/composition/operations/vitest.js";
import { lintNativeVitestFiles, parseOxlintVitestOutput } from "#src/features/analysis/infrastructure/eslint/oxlint-vitest-runner.js";
import { deduplicateVitestDiagnostics } from "#src/features/analysis/infrastructure/eslint/testing-system-vitest.js";
import { nativeVitestRulePlans } from "#src/features/analysis/infrastructure/eslint/vitest-eslint-config.js";
import type { TestingSystemDeclaration } from "#src/features/architecture/index.js";

const roots: string[] = [];

function hasNativeExecutor(diagnostic: { evidence?: unknown }) {
  const evidence = diagnostic.evidence;
  if (evidence === null || typeof evidence !== "object" || !("logicalExecutor" in evidence)) return false;
  const executor = evidence.logicalExecutor;
  return executor !== null && typeof executor === "object" && "provider" in executor && executor.provider === "oxlint" &&
    "integration" in executor && executor.integration === "native";
}

interface QualityOptions {
  filename?: string;
  language?: string;
  testing?: Parameters<typeof runTestingSystemVitestQuality>[0]["config"]["testing"];
  testingSystem?: TestingSystemDeclaration;
  standalone?: boolean;
  files?: Record<string, string>;
  root?: string | null;
}

function testingSystem(apiVersion: TestingSystemDeclaration["apiVersion"] = "monoatlas.testing-system/v2",
  include = "packages/example/tests/**/*.test.js", management: "managed" | "unmanaged" = "managed"): TestingSystemDeclaration {
  const shared = {
    convention: "owner-mirror/v1" as const,
    owners: [{ owner: "package:example" as const, sourceRoots: ["src"], testRoot: "tests", management, reason: null }],
    suites: [{ id: "example-unit", owner: "package:example" as const, kind: "unit" as const, runner: "vitest" as const,
      runnerVersion: "5.1.2", bridgeVersion: null, cwd: ".", config: null, command: null, retryPolicy: { retries: 0 },
      requiredCapabilities: ["quality" as const], files: { include: [include], exclude: [] }, timeoutMs: 1_000,
      environment: "node" as const, participants: [], variants: [], prerequisites: [],
      coverage: { mode: "none" as const, metrics: [], thresholds: {}, include: [], exclude: [] } }],
    gates: [], requirements: [], quarantine: [], deviations: [],
  };
  if (apiVersion === "monoatlas.testing-system/v2") return { ...shared, apiVersion, vitestPolicy: {
    scope: "all-managed-vitest", execution: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false },
    nestedAnalysis: { matlasCheckMaxWorkers: 1 },
  } };
  if (apiVersion === "monoatlas.testing-system/v1") return { ...shared, apiVersion };
  return { ...shared, apiVersion: "monoatlas.testing-system/v3", vitestPolicy: {
    scope: "all-managed-vitest", execution: { pool: "forks" as const, isolate: true as const,
      fileParallelism: true as const, sequenceConcurrent: false as const }, nestedAnalysis: { matlasCheckMaxWorkers: 1 },
  }, suites: shared.suites.map((suite) => ({ ...suite, executionPolicy: {
    environmentProof: "project" as const, maxWorkers: null, maxConcurrency: null, budget: null,
  } })) };
}

async function run(source: string, rules: Record<string, unknown> = {}, { filename = "packages/example/tests/src/unit.test.js", language = "javascript", testing = {}, testingSystem: declaredTestingSystem, standalone = false, files = {}, root: existingRoot = null }: QualityOptions = {}) {
  const root = existingRoot ?? await fs.mkdtemp(path.join(os.tmpdir(), "monoatlas-vitest-quality-"));
  if (!existingRoot) roots.push(root);
  const absolute = path.join(root, filename);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, source);
  for (const [relative, contents] of Object.entries(files)) {
    const target = path.join(root, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, contents);
  }
  const result = await runTestingSystemVitestQuality({ root,
    config: { paths: testing.client ? { source: "client/src", tests: "client/tests", features: "client/src/features" } : {},
      testingSystem: declaredTestingSystem, testing, tooling: { rules }, model: { applications: [] } },
    inventory: { files: [{ path: filename, owner: filename.startsWith("client/") ? "application:client" : "package:example",
      executable: true, runner: "vitest", language, assignedSuites: ["client-unit"] }] }, standalone });
  return { ...result, root };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("testing-system Vitest ESLint adapter", () => {
  it("routes focused, assertion-free and floating async assertion findings to registry IDs", async () => {
    const result = await run(`
      import { it, expect } from "vitest";
      it.only("focused", () => {});
      it("floating", async () => { expect(Promise.resolve(1)).resolves.toBe(1); });
    `);

    expect(result.diagnostics.map(({ ruleId }) => ruleId)).toEqual(expect.arrayContaining([
      "VITEST-001", "VITEST-005", "VITEST-016",
    ]));
    expect(result.records.some(({ ruleId, executor }) => ruleId === "VITEST-005" &&
      executor.provider === "@vitest/eslint-plugin" && executor.integration === "eslint-plugin" && executor.rule === "vitest/no-focused-tests")).toBe(true);
  });

  it("runs all native Oxlint Vitest checks through v2 and records per-rule file coverage", async () => {
    const inlineSnapshot = ["`", ...Array.from({ length: 52 }, (_, index) => `snapshot line ${index + 1}`), "`"].join("\n");
    const result = await run(`
      import { beforeEach, describe, expect, it, test, vi } from "vitest";
      if (true) it("conditional registration", () => {});
      describe("outer", () => describe("second", () => describe("third", () => describe("fourth", () => {
        it("nested case", () => {});
      }))));
      describe("duplicate hooks", () => {
        beforeEach(() => {});
        beforeEach(() => {});
        it("has setup", () => {});
      });
      test.todo("pending case");
      test("poll assertion", () => { expect.poll(() => 1).toBe(1); });
      test("unbounded throw assertion", () => { expect(() => { throw new Error("actual"); }).toThrow(); });
      import fs from "node:fs";
      fs.writeFileSync("temporary.txt", "test");
      test("snapshots", () => {
        expect("large").toMatchInlineSnapshot(${inlineSnapshot});
        expect("first").toMatchSnapshot();
        expect("second").toMatchSnapshot();
      });
    `, {}, { testingSystem: testingSystem() });

    const expected = ["VITEST-016", "VITEST-019", "VITEST-032", "VITEST-033", "VITEST-034", "VITEST-035", "VITEST-036", "VITEST-038", "VITEST-039"];
    expect(result.diagnostics.map(({ ruleId }) => ruleId)).toEqual(expect.arrayContaining(expected));
    for (const ruleId of expected) {
      expect(result.records.some(({ executor, ruleId: recorded, scope }) => recorded === ruleId &&
        executor.provider === "oxlint" && executor.integration === "native" && scope.coverage === "observed" &&
        scope.paths.includes("packages/example/tests/src/unit.test.js"))).toBe(true);
    }

    const legacy = await run(`import { it } from "vitest"; if (true) it("conditional", () => {});`, {}, {
      testingSystem: testingSystem("monoatlas.testing-system/v1"),
    });
    expect(legacy.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-032");
    expect(legacy.records.some(({ ruleId, executor }) => ruleId === "VITEST-032" && executor.provider === "oxlint")).toBe(false);

    const unmanaged = await run(`import { it } from "vitest"; if (true) it("conditional", () => {});`, {}, {
      testingSystem: testingSystem("monoatlas.testing-system/v2", "packages/example/tests/**/*.test.js", "unmanaged"),
    });
    expect(unmanaged.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-032");
    expect(unmanaged.records.some(({ ruleId, executor }) => ruleId === "VITEST-032" && executor.provider === "oxlint")).toBe(false);
  });

  it("applies native Vitest severity, disablement, and path exceptions to diagnostics and coverage", async () => {
    const filename = "packages/example/tests/src/unit.test.js";
    const source = `import { it } from "vitest"; if (true) it("conditional", () => {});`;
    const raised = await run(source, { "VITEST-032": { severity: "error" } }, { testingSystem: testingSystem() });
    expect(raised.diagnostics.find(({ ruleId }) => ruleId === "VITEST-032")).toMatchObject({ severity: "error" });

    const disabled = await run(source, { "VITEST-032": { enabled: false } }, { testingSystem: testingSystem() });
    expect(disabled.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-032");
    expect(disabled.records.some(({ ruleId, executor }) => ruleId === "VITEST-032" && executor.provider === "oxlint")).toBe(false);

    const excepted = await run(source, { "VITEST-032": { exceptions: [filename] } }, { testingSystem: testingSystem() });
    expect(excepted.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-032");
    expect(excepted.records.some(({ ruleId, executor }) => ruleId === "VITEST-032" && executor.provider === "oxlint")).toBe(false);
  });

  it("activates hoisted API placement only for v3 suites with an execution policy", async () => {
    const source = `import { it, vi } from "vitest"; it("installs a late mock", () => { vi.mock("./service"); });`;
    const active = await run(source, {}, { testingSystem: testingSystem("monoatlas.testing-system/v3") });
    expect(active.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "VITEST-040", severity: "warning", location: expect.objectContaining({ line: 1 }) }),
    ]));
    expect(active.records).toContainEqual(expect.objectContaining({ ruleId: "VITEST-040",
      executor: expect.objectContaining({ provider: "oxlint", integration: "native", rule: "vitest/hoisted-apis-on-top" }),
      scope: expect.objectContaining({ coverage: "observed", paths: ["packages/example/tests/src/unit.test.js"] }) }));

    const modulePlacement = await run(`import { expect, it, vi } from "vitest"; const initialized = true; vi.mock("./service"); it("uses the module setup", () => { expect(initialized).toBe(true); });`, {}, {
      testingSystem: testingSystem("monoatlas.testing-system/v3"),
    });
    expect(modulePlacement.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-040");
    expect(modulePlacement.records).toContainEqual(expect.objectContaining({ ruleId: "VITEST-040",
      executor: expect.objectContaining({ provider: "oxlint", integration: "native", rule: "vitest/hoisted-apis-on-top" }) }));

    const activeSystem = testingSystem("monoatlas.testing-system/v3");
    const activeSuite = activeSystem.suites[0];
    if (!activeSuite) throw new Error("Expected the fixture Vitest suite.");
    const inactive = await run(source, {}, { testingSystem: { ...activeSystem, vitestPolicy: null,
      suites: [{ ...activeSuite, executionPolicy: null }] } });
    expect(inactive.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-040");
    expect(inactive.records.some(({ ruleId }) => ruleId === "VITEST-040")).toBe(false);
  });

  it("keeps VITEST-037 TypeScript-only and prefers a native duplicate finding once", async () => {
    const source = `
      import { it, test, vi } from "vitest";
      vi.mock("./service", () => ({ value: 1 }));
      test.todo("pending case");
    `;
    const javascript = await run(source, {}, { testingSystem: testingSystem() });
    expect(javascript.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-037");
    expect(javascript.diagnostics.filter(({ ruleId }) => ruleId === "VITEST-019")).toHaveLength(1);

    const typescript = await run(source, {}, {
      filename: "packages/example/tests/src/unit.test.ts",
      language: "typescript",
      testingSystem: testingSystem("monoatlas.testing-system/v2", "packages/example/tests/**/*.test.ts"),
    });
    expect(typescript.diagnostics.map(({ ruleId }) => ruleId)).toContain("VITEST-037");
    expect(typescript.records.some(({ ruleId, executor }) => ruleId === "VITEST-037" &&
      executor.provider === "oxlint" && executor.rule === "vitest/prefer-import-in-mock")).toBe(true);
  });

  it("preserves separate native VITEST-016 assertions and deduplicates only identical cross-provider ranges", async () => {
    const source = `
      import { it, expect } from "vitest";
      it("has two floating polls", () => { expect.poll(() => 1).toBe(1); expect.poll(() => 2).toBe(2); });
    `;
    const native = await run(source, {}, { testingSystem: testingSystem() });
    const findings = native.diagnostics.filter(({ ruleId }) => ruleId === "VITEST-016");
    expect(findings).toHaveLength(2);
    expect(findings.every((diagnostic) => hasNativeExecutor(diagnostic))).toBe(true);
    expect(native.records).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "VITEST-016", executor: expect.objectContaining({ provider: "@vitest/eslint-plugin" }) }),
      expect.objectContaining({ ruleId: "VITEST-016", executor: expect.objectContaining({ provider: "oxlint", integration: "native" }) }),
    ]));

    const first = findings.at(0);
    const second = findings.at(1);
    if (!first || !second) throw new Error("Expected two independent native poll findings.");
    const javascript = (diagnostic: typeof first) => ({ ...diagnostic,
      evidence: { logicalExecutor: { provider: "@vitest/eslint-plugin", integration: "eslint-plugin", rule: "vitest/valid-expect" } },
    });
    const paired = deduplicateVitestDiagnostics([
      { owner: "package:example", diagnostic: javascript(first) },
      { owner: "package:example", diagnostic: first },
      { owner: "package:example", diagnostic: javascript(second) },
      { owner: "package:example", diagnostic: second },
    ]);
    expect(paired).toHaveLength(2);
    expect(paired.every(({ diagnostic }) => hasNativeExecutor(diagnostic))).toBe(true);

    const priorEndColumn = typeof first.location?.endColumn === "number" ? first.location.endColumn
      : typeof first.location?.column === "number" ? first.location.column : 1;
    const differentRange = { ...first, location: { ...first.location, endColumn: priorEndColumn + 1 } };
    expect(deduplicateVitestDiagnostics([
      { owner: "package:example", diagnostic: javascript(first) },
      { owner: "package:example", diagnostic: first },
      { owner: "package:example", diagnostic: differentRange },
    ])).toHaveLength(2);
    expect(deduplicateVitestDiagnostics([
      { owner: "package:example", diagnostic: javascript(first) },
      { owner: "application:example", diagnostic: first },
    ])).toHaveLength(2);
  });

  it("aborts an in-flight native Oxlint subprocess", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "monoatlas-vitest-oxlint-cancel-"));
    roots.push(root);
    const controller = new AbortController();
    const plan = nativeVitestRulePlans().filter(({ code }) => code === "VITEST-032");
    const files = new Map([["packages/example/tests/src/unit.test.js", { owner: "package:example", rules: plan }]]);
    const timer = setTimeout(() => controller.abort(), 5);
    try {
      await expect(lintNativeVitestFiles({ root, files, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      clearTimeout(timer);
    }
  });

  it("rejects native execution that does not count every requested file", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "monoatlas-vitest-oxlint-missing-"));
    roots.push(root);
    const plan = nativeVitestRulePlans().filter(({ code }) => code === "VITEST-032");
    const files = new Map([["packages/example/tests/src/missing.test.js", { owner: "package:example", rules: plan }]]);
    expect(() => parseOxlintVitestOutput({ root, output: JSON.stringify({ diagnostics: [], number_of_files: 0, number_of_rules: 1 }),
      files: ["packages/example/tests/src/missing.test.js"], rules: plan })).toThrow("Oxlint analyzed 0 of 1 requested Vitest files.");
    await expect(lintNativeVitestFiles({ root, files })).rejects.toThrow(/No files found to lint|Oxlint analyzed 0 of 1/);
  });

  it("respects rule disablement and file exceptions in diagnostics and execution records", async () => {
    const result = await run(`
      import { it, expect } from "vitest";
      it.only("focused", () => {});
      it("empty", () => {});
    `, {
      "VITEST-001": { exceptions: ["packages/example/tests/**"] },
      "VITEST-005": { enabled: false },
    });

    expect(result.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-001");
    expect(result.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-005");
    expect(result.records.some(({ ruleId }) => ruleId === "VITEST-001" || ruleId === "VITEST-005")).toBe(false);
  });

  it("keeps independent public severities for two requirements sharing a Vitest rule", async () => {
    const result = await run(`
      import { test } from "vitest";
      test("missing callback");
      test.skip("pending", () => {});
    `, {
      "VITEST-018": { severity: "warning" },
      "VITEST-019": { severity: "error" },
    });

    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "VITEST-018", severity: "warning" }),
      expect.objectContaining({ ruleId: "VITEST-019", severity: "error" }),
    ]));
  });

  it("accepts only local and one-hop imported helpers verified by real Vitest matcher calls", async () => {
    const result = await run(`
      import { it, expect } from "vitest";
      import { expectRegistryRule as checkRegistry } from "./support/registry-helper.js";
      function localCheck(value) { expect(value).toBeTruthy(); }
      function fakeCheck() { return true; }
      it("local helper", () => { localCheck(1); });
      it("imported helper", () => { checkRegistry({}); });
      it("direct assertion alongside helpers", () => { expect(1).toBe(1); });
      it("same-name fake", () => { fakeCheck(); });
    `, {}, { files: { "packages/example/tests/src/support/registry-helper.js": `
      import { expect as verify } from "vitest";
      export function expectRegistryRule(value) { verify(value).toBeDefined(); }
    ` } });

    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "VITEST-001")).toHaveLength(1);
    expect(result.diagnostics.find(({ ruleId }) => ruleId === "VITEST-001")?.location?.file).toContain("unit.test.js");
  });

  it("rechecks imported helper content on a later quality pass", async () => {
    const filename = "packages/example/tests/src/unit.test.js";
    const source = `
      import { it } from "vitest";
      import { checkRegistry } from "./support/registry-helper.js";
      it("uses the imported helper", () => { checkRegistry(); });
    `;
    const helperPath = "packages/example/tests/src/support/registry-helper.js";
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "monoatlas-vitest-helper-refresh-"));
    roots.push(root);
    const valid = await run(source, {}, { root, filename, files: { [helperPath]: `
      import { expect } from "vitest";
      export function checkRegistry(value) { expect(value).toBeDefined(); }
    ` } });
    expect(valid.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-001");

    const changed = await run(source, {}, { root, filename, files: { [helperPath]: `
      export function checkRegistry(value) { return Boolean(value); }
    ` } });
    expect(changed.diagnostics.map(({ ruleId }) => ruleId)).toContain("VITEST-001");
  });

  it("checks cancellation between inventory files", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(runTestingSystemVitestQuality({ root: process.cwd(), config: { tooling: { rules: {} }, model: { applications: [] } },
      inventory: { files: [{ path: "one.test.js", owner: "package:example", executable: true, runner: "vitest", language: "javascript" }] },
      signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  });

  it("does not whitelist an imported helper name when a local binding shadows it", async () => {
    const result = await run(`
      import { it } from "vitest";
      import { checkRegistry } from "./support/registry-helper.js";
      it("shadowed helper", (checkRegistry) => { checkRegistry(); });
    `, {}, { files: { "packages/example/tests/src/support/registry-helper.js": `
      import { expect } from "vitest";
      export function checkRegistry(value) { expect(value).toBeDefined(); }
    ` } });

    expect(result.diagnostics.map(({ ruleId }) => ruleId)).toContain("VITEST-001");
  });

  it("does not whitelist a local helper shadowed by a callback parameter", async () => {
    const result = await run(`
      import { it, expect } from "vitest";
      function localCheck(value) { expect(value).toBeDefined(); }
      it("shadowed local helper", (localCheck) => { localCheck(); });
    `);

    expect(result.diagnostics.map(({ ruleId }) => ruleId)).toContain("VITEST-001");
  });

  it("allows Vitest's supported assertion message and rejects a third expect argument", async () => {
    const result = await run(`
      import { it, expect } from "vitest";
      it("two arguments", () => { expect(1, "one is expected").toBe(1); });
      it("no arguments", () => { expect().toBe(1); });
      it("too many arguments", () => { expect(1, "one is expected", true).toBe(1); });
    `);

    expect(result.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-001");
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "VITEST-023")).toHaveLength(2);
  });

  it("routes only unobserved stored async assertions to VITEST-016", async () => {
    const observed = await run(`
      import { it, expect } from "vitest";
      import * as vitest from "vitest";
      it("observes stored assertions", async () => {
        const pendingAssertion = expect(Promise.resolve(1)).resolves.toBe(1);
        await Promise.all([pendingAssertion]);
      });
      it("returns stored assertions", () => {
        const returnedAssertion = vitest.expect(Promise.resolve(2)).resolves.toBe(2);
        return Promise.all([returnedAssertion]);
      });
    `);
    expect(observed.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-016");

    const floating = await run(`
      import { it, expect } from "vitest";
      it("leaves a floating assertion visible", () => {
        const pendingAssertion = expect(Promise.resolve(1)).resolves.toBe(1);
      });
    `);
    expect(floating.diagnostics.map(({ ruleId }) => ruleId)).toContain("VITEST-016");

    const partiallyObserved = await run(`
      import { it, expect } from "vitest";
      it("keeps a second unobserved assertion visible", async () => {
        const observedAssertion = expect(Promise.resolve(1)).resolves.toBe(1);
        const floatingAssertion = expect(Promise.resolve(2)).resolves.toBe(2);
        await Promise.all([observedAssertion]);
        void observedAssertion;
      });
    `);
    expect(partiallyObserved.diagnostics.filter(({ ruleId }) => ruleId === "VITEST-016")).toHaveLength(2);

    const floatingAggregate = await run(`
      import { it, expect } from "vitest";
      it("does not treat an unawaited aggregate as observed", () => {
        const pendingAssertion = expect(Promise.resolve(1)).resolves.toBe(1);
        Promise.all([pendingAssertion]);
      });
    `);
    expect(floatingAggregate.diagnostics.map(({ ruleId }) => ruleId)).toContain("VITEST-016");
  });

  it("does not treat boxed, wrapped or cross-closure assertions as observed", async () => {
    const result = await run(`
      import { it, expect } from "vitest";
      function drop(value) { return value; }
      it("keeps unsupported flows visible", async () => {
        const boxedAssertion = { value: expect(Promise.resolve(1)).resolves.toBe(1) };
        await Promise.all([boxedAssertion]);
        const wrappedAssertion = drop(expect(Promise.resolve(2)).resolves.toBe(2));
        await Promise.all([wrappedAssertion]);
        const pendingAssertion = expect(Promise.resolve(3)).resolves.toBe(3);
        async function unusedHelper() { await Promise.all([pendingAssertion]); }
      });
    `);

    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "VITEST-016")).toHaveLength(3);
  });

  it("parses typed TSX and keeps the standalone owner pass canonical for legacy client files", async () => {
    const filename = "client/tests/src/smoke.unit.test.tsx";
    const testing = { client: {} };
    const source = `
      import type { ReactNode } from "react";
      import { it } from "vitest";
      type Props = { children: ReactNode };
      const element = <div>typed JSX</div>;
      it.only("focused typed JSX", () => { void element; });
    `;
    const base = { filename, language: "typescript", testing };

    const delegated = await run(source, {}, base);
    const standalone = await run(source, {}, { ...base, standalone: true });

    expect(delegated.diagnostics).toEqual([]);
    expect(delegated.capability.status).toBe("delegated");
    expect(standalone.diagnostics.map(({ ruleId }) => ruleId)).toContain("VITEST-005");
    expect(standalone.records.some(({ ruleId, executor }) => ruleId === "VITEST-005" &&
      executor.provider === "@vitest/eslint-plugin" && executor.rule === "vitest/no-focused-tests")).toBe(true);
    expect(standalone.capability.owners[0].suites).toEqual(["client-unit"]);
  });
});
