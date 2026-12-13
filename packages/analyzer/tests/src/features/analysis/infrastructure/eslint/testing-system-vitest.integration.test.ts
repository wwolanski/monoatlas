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

import { runTestingSystemVitestQuality } from "#src/features/analysis/infrastructure/eslint/testing-system-vitest.js";

const roots: string[] = [];
interface QualityOptions {
  filename?: string;
  language?: string;
  testing?: Parameters<typeof runTestingSystemVitestQuality>[0]["config"]["testing"];
  standalone?: boolean;
  files?: Record<string, string>;
  root?: string | null;
}

async function run(source: string, rules: Record<string, unknown> = {}, { filename = "packages/example/tests/src/unit.test.js", language = "javascript", testing = {}, standalone = false, files = {}, root: existingRoot = null }: QualityOptions = {}) {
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
      testing, tooling: { rules }, model: { applications: [] } },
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
