import { describe, expect, it } from "vitest";

import { runnerQualityMessages } from "@/domain/rules/registry/tests/runner-quality.js";
import { analyzeTestQuality } from "@/infrastructure/repository/testing-quality.js";

const codes = (source, runner, config = {}) => analyzeTestQuality({
  source,
  runner,
  file: "packages/example/tests/order.integration.test.ts",
  root: "/repo",
  ...config,
}).diagnostics.map(({ ruleId }) => ruleId);

describe("runner test quality recognition", () => {
  it("recognizes imported Vitest APIs and keeps focused, pending, and assertion rules distinct", () => {
    const diagnostics = codes(`
      import { describe as suite, it as scenario, expect as check } from 'vitest';
      suite.only('order', () => {
        scenario.skip('loads order', () => {
          if (true) check(1).toBe(1);
        });
      });
    `, "vitest");

    expect(diagnostics).toContain("VITEST-005");
    expect(diagnostics).toContain("VITEST-019");
    expect(diagnostics).toContain("VITEST-003");
    expect(diagnostics).not.toContain("TEST-035");
    expect(diagnostics).not.toContain("TEST-036");
  });

  it("recognizes aliased Node test and assert imports without treating other calls as assertions", () => {
    const result = analyzeTestQuality({
      source: `
        import { test as scenario } from 'node:test';
        import assert from 'node:assert/strict';
        scenario('works', () => assert.strictEqual(2 + 2, 4));
      `,
      runner: "node-test",
      file: "packages/example/tests/math.unit.test.js",
      root: "/repo",
    });

    expect(result.tests).toEqual({ staticallyRecognized: 1 });
    expect(result.diagnostics).toEqual([]);
    expect(result.capabilities.status).toBe("partial");
    expect(result.capabilities.limitations).toContain("custom-assertion-wrappers-not-followed");
  });

  it.each([
    "import scenario from 'node:test';",
    "import { default as scenario } from 'node:test';",
    "const scenario = require('node:test');",
  ])("recognizes the callable Node default export: %s", (declaration) => {
    const result = analyzeTestQuality({
      source: `${declaration}\nimport assert from 'node:assert/strict';\nscenario('works', () => assert.equal(2, 2));`,
      runner: "node-test",
      file: "tests/scripts/default.unit.test.js",
    });
    expect(result.tests.staticallyRecognized).toBe(1);
    expect(result.diagnostics).toEqual([]);
  });

  it("keeps other default imports outside the Node test declaration profile", () => {
    const result = analyzeTestQuality({
      source: "import scenario from 'node:test/reporters'; scenario('outside profile', () => {});",
      runner: "node-test",
    });
    expect(result.tests.staticallyRecognized).toBe(0);
    expect(result.capabilities.limitations).toContain("no-recognized-test-declaration");
  });

  it("recognizes Node CommonJS destructured runner and assertion imports", () => {
    const result = analyzeTestQuality({
      source: `
        const { test: scenario } = require('node:test');
        const { strictEqual } = require('node:assert/strict');
        scenario('works', () => strictEqual(3, 3));
      `,
      runner: "node-test",
      file: "packages/example/tests/math.unit.cjs",
      root: "/repo",
    });

    expect(result.tests.staticallyRecognized).toBe(1);
    expect(result.diagnostics).toEqual([]);
  });

  it("recognizes Node test context assertion methods and asynchronous rejection assertions", () => {
    const diagnostics = codes(`
      import { test } from 'node:test';
      test('sync context assertion', (context) => context.assert.strictEqual(1, 1));
      test('unobserved rejection', (context) => { context.assert.rejects(Promise.reject(new Error())); });
    `, "node-test");

    expect(diagnostics).toContain("TEST-035");
    expect(diagnostics).not.toContain("VITEST-001");
  });

  it("uses Vitest globals only when the managed runner explicitly enables them", () => {
    const source = `test('works', () => expect(1).toBe(1));`;
    expect(analyzeTestQuality({ source, runner: "vitest" }).diagnostics).toEqual([]);
    expect(analyzeTestQuality({ source, runner: "vitest", globals: true }).diagnostics).toEqual([]);
    expect(analyzeTestQuality({ source: `test('empty', () => {})`, runner: "vitest", globals: true }).diagnostics)
      .toContainEqual(expect.objectContaining({ ruleId: "VITEST-001" }));
  });

  it("reports unawaited Playwright assertions, browser work, and focused declarations", () => {
    const diagnostics = codes(`
      import { test as scenario, expect as check } from '@playwright/test';
      scenario.only('checkout', async ({ page: appPage }) => {
        appPage.goto('/checkout');
        check(appPage.getByRole('heading')).toHaveText('Checkout');
      });
    `, "playwright");

    expect(diagnostics).toEqual(expect.arrayContaining(["VITEST-005", "TEST-035", "TEST-036"]));
    expect(diagnostics).not.toContain("VITEST-016");
  });

  it("recognizes focused Playwright describe blocks and in-test skip calls", () => {
    const diagnostics = codes(`
      import { test as scenario } from '@playwright/test';
      scenario.describe.only('checkout', () => {
        scenario('desktop checkout', () => { scenario.skip(process.platform === 'win32'); });
      });
    `, "playwright");

    expect(diagnostics).toContain("VITEST-005");
    expect(diagnostics).toContain("VITEST-019");
  });

  it("accepts awaited operations and returned asynchronous assertions", () => {
    const diagnostics = codes(`
      import { test, expect } from '@playwright/test';
      test('checkout', async ({ page }) => {
        await page.goto('/checkout');
        return expect(page.getByRole('heading')).toHaveText('Checkout');
      });
    `, "playwright");

    expect(diagnostics).toEqual([]);
  });

  it("does not require awaits for synchronous Playwright generic matchers", () => {
    const diagnostics = codes(`
      import { test, expect } from '@playwright/test';
      test('model values', () => {
        expect(design.paths).toEqual(['/']);
        expect(response.status()).toBe(200);
        expect(result).toMatchObject({ ok: true });
      });
    `, "playwright");

    expect(diagnostics).toEqual([]);
  });

  it("accepts deferred browser promises awaited later in the same test scope", () => {
    const diagnostics = codes(`
      import { test, expect } from '@playwright/test';
      test('download', async ({ page }) => {
        const downloadPromise = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Export' }).click();
        const download = await downloadPromise;
        expect(download.suggestedFilename()).toBe('report.csv');
      });
    `, "playwright");

    expect(diagnostics).toEqual([]);
  });

  it("accepts browser operations observed through Promise.all and flags omitted web-first assertions", () => {
    const diagnostics = codes(`
      import { test, expect } from '@playwright/test';
      test('parallel setup', async ({ page }) => {
        await Promise.all([page.goto('/checkout'), page.getByRole('heading').waitFor()]);
        expect(page.getByRole('heading')).toBeVisible();
      });
    `, "playwright");

    expect(diagnostics).toContain("TEST-035");
    expect(diagnostics).not.toContain("TEST-036");
  });

  it("reports missing assertions, conditional assertions, and callbacks for Node tests", () => {
    const diagnostics = codes(`
      import { test } from 'node:test';
      import { strictEqual } from 'node:assert';
      test('missing assertion', () => calculate());
      test('conditional', () => { if (enabled) strictEqual(1, 1); });
      test('missing callback');
    `, "node-test");

    expect(diagnostics).toContain("VITEST-001");
    expect(diagnostics).toContain("VITEST-003");
    expect(diagnostics).toContain("VITEST-018");
  });

  it("applies each rule's disabled, severity, and path exception independently", () => {
    const result = analyzeTestQuality({
      source: `import { test } from 'vitest'; test.only('focused', () => {}); test.skip('pending', () => {});`,
      runner: "vitest",
      file: "packages/example/tests/order.unit.test.js",
      root: "/repo",
      ruleControls: {
        "VITEST-005": { enabled: false },
        "VITEST-019": { severity: "warn" },
        "VITEST-001": { exceptions: ["packages/example/tests/**"] },
      },
    });

    expect(result.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-005");
    expect(result.diagnostics.find(({ ruleId }) => ruleId === "VITEST-001")).toBeUndefined();
    expect(result.diagnostics.find(({ ruleId }) => ruleId === "VITEST-019").severity).toBe("warning");
  });

  it("keeps unrecognized runners and files outside the selected API profile visible as partial", () => {
    const result = analyzeTestQuality({
      source: `import { test } from 'vitest'; test('ignored here', () => {});`,
      runner: "node-test",
      file: "packages/example/tests/order.unit.test.js",
      root: "/repo",
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.tests.staticallyRecognized).toBe(0);
    expect(result.capabilities.limitations).toContain("no-recognized-test-declaration");
  });

  it("declares separate asynchronous assertion and browser operation requirements", () => {
    expect(runnerQualityMessages.nodePlaywrightAsyncAssertion.code).toBe("TEST-035");
    expect(runnerQualityMessages.playwrightBrowserOperation.code).toBe("TEST-036");
    expect(runnerQualityMessages.nodePlaywrightAsyncAssertion.summary).not.toBe(runnerQualityMessages.playwrightBrowserOperation.summary);
    expect(runnerQualityMessages.nodePlaywrightAsyncAssertion.executors[0].file).toBe("src/infrastructure/repository/testing-quality.js");
  });
});
