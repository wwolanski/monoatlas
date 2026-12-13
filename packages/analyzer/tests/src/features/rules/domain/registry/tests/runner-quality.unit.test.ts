import { describe, expect, it } from "vitest";

import { runnerQualityMessages } from "#src/features/rules/domain/registry/tests/runner-quality.js";
import { analyzeTestQuality, type TestQualityOptions } from "#src/features/testing/infrastructure/adapters/out/repository/testing-quality.js";

type Controls = Record<string, { enabled?: boolean; severity?: "warn"; exceptions?: string[] }>;

const codes = (source: string, runner: TestQualityOptions["runner"], config: { ruleControls?: Controls } = {}) => analyzeTestQuality({
  source,
  runner,
  file: "packages/example/tests/order.integration.test.ts",
  root: "/repo",
  ...config,
}).diagnostics.map(({ ruleId }) => ruleId);

describe("runner test quality recognition", () => {
  it("reports parser diagnostics with source locations when the AST has no node methods", () => {
    const result = analyzeTestQuality({
      source: "import { test } from 'node:test';\ntest('unfinished', () => {",
      runner: "node-test",
      file: "tests/unfinished.unit.test.mjs",
    });

    expect(result).toMatchObject({
      diagnostics: [],
      tests: { staticallyRecognized: 0 },
      capabilities: { status: "error", limitations: ["parser-error"] },
      errors: [expect.objectContaining({ message: "'}' expected.", line: 2, column: 27 })],
    });
  });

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
    expect(result.capabilities.limitations).toContain("arbitrary-assertion-wrappers-not-followed");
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

  it("checks assertions in each statically selected Playwright registration variant", () => {
    const diagnostics = codes(`
      import { test, expect } from '@playwright/test';
      for (const stage of ['review', 'author'] as const) {
        test(stage, ({ request }) => {
          const moderation = stage === 'review';
          if (moderation) expect(1).toBe(1);
          else expect(2).toBe(2);
          if (moderation && request) expect(3).toBe(3);
        });
      }
      for (const { role: variant, valid } of [{ role: 'review', valid: true }, { role: 'author', valid: false }]) {
        test(variant, () => {
          valid ? expect(1).toBe(1) : expect(2).toBe(2);
        });
      }
    `, "playwright");

    expect(diagnostics).toEqual(["VITEST-003"]);
  });

  it("reports Playwright variants without assertions and keeps mutable or runtime guards conditional", () => {
    const diagnostics = codes(`
      import { test, expect } from '@playwright/test';
      for (const stage of ['review', 'author']) {
        test(stage, () => {
          if (stage === 'review') expect(1).toBe(1);
        });
        test(stage + ' result', ({ request: stage }) => {
          if (stage) expect(1).toBe(1);
        });
        test(stage + ' previous', async ({ request }) => {
          let previous;
          if (stage === 'review') previous = await request.get('/');
          if (previous) expect(previous.ok()).toBe(true);
          expect(stage).toBeDefined();
        });
      }
      for (const stage of stagesFromEnvironment()) {
        test(stage, () => {
          if (stage === 'review') expect(1).toBe(1);
        });
      }
    `, "playwright");

    expect(diagnostics).toEqual(["VITEST-001", "VITEST-003", "VITEST-003", "VITEST-003"]);
    expect(codes(`
      import { test, expect } from '@playwright/test';
      for (const stage of ['review', 'author']) {
        test(stage, ({ request }) => {
          if (request) expect(stage).toBeDefined();
        });
      }
    `, "playwright", { ruleControls: { "VITEST-003": { enabled: false } } })).toEqual([]);
  });

  it("treats a bound conditional Playwright skip with a reason as a runtime annotation, not a declaration", () => {
    const result = analyzeTestQuality({
      source: `
        import { test as scenario, expect as check } from '@playwright/test';
        scenario('conditional environment', async () => {
          scenario.skip(process.platform === 'win32', 'This environment does not provide the required browser host.');
          check(true).toBe(true);
        });
        scenario('shadowed test alias', () => {
          const scenario = { skip() {} };
          scenario.skip(process.platform === 'win32', 'This is an unrelated local helper.');
          check(true).toBe(true);
        });
        scenario('array binding hole', ([, platform]) => {
          scenario.skip(platform === 'win32', 'This callback uses a destructured environment value.');
          check(true).toBe(true);
        });
      `,
      runner: "playwright",
      file: "packages/example/tests/order.integration.test.ts",
      root: "/repo",
    });

    expect(result.tests.staticallyRecognized).toBe(3);
    expect(result.diagnostics).toEqual([]);
  });

  it("does not allow statically constant conditions to hide a runtime skip", () => {
    const diagnostics = codes(`
      import { test, expect } from '@playwright/test';
      test('constant skip conditions', () => {
        test.skip(true || false, 'This condition is always true.');
        test.skip(1 === 1, 'This condition is always true.');
        expect(true).toBe(true);
      });
    `, "playwright");

    expect(diagnostics.filter((ruleId) => ruleId === "VITEST-019")).toHaveLength(2);
    expect(diagnostics).not.toContain("VITEST-018");
  });

  it("treats definite false conditions and transparent false wrappers as runtime no-ops", () => {
    const diagnostics = codes(`
      import { test, expect } from '@playwright/test';
      test('false conditions', () => {
        test.skip(false, 'This case remains active.');
        test.skip(false);
        test.skip(((false as boolean)));
        expect(true).toBe(true);
      });
      test('true condition', () => {
        test.skip(true, 'This condition always skips the case.');
        expect(true).toBe(true);
      });
    `, "playwright");

    expect(diagnostics.filter((ruleId) => ruleId === "VITEST-019")).toHaveLength(1);
    expect(diagnostics).not.toContain("VITEST-018");
  });

  it("keeps disabled declarations and malformed or unconditional runtime skips visible once", () => {
    const result = analyzeTestQuality({
      source: `
        import { test, expect } from '@playwright/test';
        test.skip('disabled declaration', () => expect(true).toBe(true));
        test('unconditional runtime skip', () => { test.skip(); expect(true).toBe(true); });
        test('runtime skip without a reason', () => {
          test.skip(process.platform === 'win32', '   ');
          expect(true).toBe(true);
        });
        test.skip('missing declaration callback');
      `,
      runner: "playwright",
      file: "packages/example/tests/order.integration.test.ts",
      root: "/repo",
    });
    const disabled = result.diagnostics.filter(({ ruleId }) => ruleId === "VITEST-019");

    expect(disabled.map(({ evidence }) => evidence.kind)).toEqual([
      "disabled-test", "runtime-skip", "runtime-skip", "disabled-test",
    ]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "VITEST-018")).toHaveLength(1);
  });

  it("applies VITEST-019 controls to Playwright disabled declarations", () => {
    const source = `import { test, expect } from '@playwright/test'; test.skip('disabled', () => expect(true).toBe(true));`;
    const analyze = (ruleControls: Controls) => analyzeTestQuality({
      source,
      runner: "playwright",
      file: "packages/example/tests/order.integration.test.ts",
      root: "/repo",
      ruleControls,
    });

    expect(analyze({}).diagnostics.map(({ ruleId }) => ruleId)).toEqual(["VITEST-019"]);
    expect(analyze({ "VITEST-019": { enabled: false } }).diagnostics.map(({ ruleId }) => ruleId)).not.toContain("VITEST-019");
    expect(analyze({ "VITEST-019": { severity: "warn" } }).diagnostics.find(({ ruleId }) => ruleId === "VITEST-019")?.severity)
      .toBe("warning");
    expect(analyze({ "VITEST-019": { exceptions: ["packages/example/tests/**"] } }).diagnostics.map(({ ruleId }) => ruleId))
      .not.toContain("VITEST-019");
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

  it.each([
    "const result = assert.rejects(pending); await release(); await result;",
    "const result = (assert.rejects(pending)); await release(() => { return true; }); await (result);",
    "const result = assert.rejects(pending); return result;",
    "const result = assert.doesNotReject(pending); return await result;",
  ])("recognizes the result of a stored Node assertion: %s", (body) => {
    expect(codes(`
      import test from 'node:test';
      import assert from 'node:assert/strict';
      test('stored assertion', async () => { ${body} });
    `, "node-test")).toEqual([]);
  });

  it.each([
    "const result = assert.rejects(pending); await release();",
    "const result = assert.rejects(pending); await other;",
    "const result = assert.rejects(pending); if (flag) await result;",
    "const result = assert.rejects(pending); if (flag) { return; } await result;",
    "const result = assert.rejects(pending); if (flag) { throw new Error(); } await result;",
    "const result = assert.rejects(pending); { const result = other; await result; }",
    "const result = assert.rejects(pending); await release(async () => { await result; });",
    "let result = assert.rejects(pending); result = other; await result;",
    "const result = [assert.rejects(pending)]; await result;",
    "const result = void assert.rejects(pending); await result;",
  ])("reports a stored Node assertion without unconditional observation: %s", (body) => {
    expect(codes(`
      import test from 'node:test';
      import assert from 'node:assert/strict';
      test('stored assertion', async () => { ${body} });
    `, "node-test")).toContain("TEST-035");
  });

  it("observes async assertions through awaited or returned rejection-preserving promise chains", () => {
    const diagnostics = codes(`
      import { test, expect } from '@playwright/test';
      test('catch and rethrow', async () => {
        await expect(locator).toHaveText('ready').catch((error) => { throw new Error(String(error)); });
      });
      test('then', () => {
        return expect(locator).toHaveText('ready').then((value) => value);
      });
      test('finally', async () => {
        await expect(locator).toHaveText('ready').finally(() => cleanup());
      });
    `, "playwright");

    expect(diagnostics).not.toContain("TEST-035");
  });

  it("keeps floating and swallowed async assertion failures visible through promise chains", () => {
    const diagnostics = codes(`
      import { test, expect } from '@playwright/test';
      test('floating catch and rethrow', async () => {
        expect(locator).toHaveText('ready').catch((error) => { throw new Error(String(error)); });
      });
      test('swallowed catch', async () => {
        await expect(locator).toHaveText('ready').catch(() => {});
      });
      test('swallowed then rejection', async () => {
        await expect(locator).toHaveText('ready').then(() => true, () => false);
      });
    `, "playwright");

    expect(diagnostics.filter((ruleId) => ruleId === "TEST-035")).toHaveLength(3);
  });

  it("does not treat Promise.reject as safe when the Promise binding could be shadowed", () => {
    const diagnostics = codes(`
      import { test, expect } from '@playwright/test';
      test('shadowed Promise rejection handler', async () => {
        const Promise = { reject: () => ({}) };
        await expect(locator).toHaveText('ready').catch(() => Promise.reject());
      });
    `, "playwright");

    expect(diagnostics).toContain("TEST-035");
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
    expect(result.diagnostics.find(({ ruleId }) => ruleId === "VITEST-019")?.severity).toBe("warning");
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
    expect(runnerQualityMessages.nodePlaywrightAsyncAssertion.executors[0].file).toBe("src/features/testing/infrastructure/adapters/out/repository/testing-quality.js");
  });
});
