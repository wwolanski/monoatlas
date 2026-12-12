import { describe, expect, it } from "vitest";

import { analyzeTestQuality } from "#src/features/testing/infrastructure/adapters/out/repository/testing-quality.js";

function diagnostics(source) {
  return analyzeTestQuality({ source, runner: "node-test", file: "tests/example.unit.test.js" }).diagnostics;
}

describe("Node test assertion helper recognition", () => {
  it("counts assertions performed by a called local helper", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import assert from "node:assert/strict";
      function checkResult(value) { assert.equal(value, 42); }
      test("called helper", () => checkResult(42));
    `);

    expect(result.map(({ ruleId }) => ruleId)).not.toContain("VITEST-001");
  });

  it("resolves every direct constant function in a multi-declarator statement", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import assert from "node:assert/strict";
      const empty = () => {}, checkLater = function () { assert.ok(true); };
      const alias = checkLater;
      test("later declarator", () => checkLater());
      test("constant alias", () => alias());
    `);

    expect(result).toEqual([]);
  });

  it("counts a passed callback only when the helper invokes it", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import assert from "node:assert/strict";
      function withDatabase(callback) { return callback(); }
      test("executed callback", () => withDatabase(() => assert.ok(true)));
      test("callback in try finally", () => {
        try { withDatabase(() => assert.ok(true)); }
        finally { cleanup(); }
      });
    `);

    expect(result.map(({ ruleId }) => ruleId)).not.toContain("VITEST-001");
  });

  it("requires async helpers and async callbacks to be observed", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import assert from "node:assert/strict";
      async function withHarness(callback) { await callback(); }
      test("observed async helper", async () => { await withHarness(async () => assert.ok(true)); });
      test("unobserved async helper", () => { withHarness(async () => assert.ok(true)); });
    `);

    expect(result.filter(({ ruleId }) => ruleId === "VITEST-001")).toHaveLength(1);
  });

  it("requires a synchronous wrapper that returns an async callback promise to be observed", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import assert from "node:assert/strict";
      function forward(callback) { return callback(); }
      test("observed forwarding", async () => { await forward(async () => assert.ok(true)); });
      test("unobserved forwarding", () => { forward(async () => assert.ok(true)); });
    `);

    expect(result.filter(({ ruleId }) => ruleId === "VITEST-001")).toHaveLength(1);
  });

  it("requires observed Node rejection assertions through imported aliases", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import { rejects as expectRejects } from "node:assert/strict";
      async function verify(pending) { expectRejects(pending); }
      test("unobserved aliased assertion", async () => { await verify(Promise.reject(new Error())); });
    `);

    expect(result.map(({ ruleId }) => ruleId)).toContain("VITEST-001");
  });

  it("counts assertions in an observed Node subtest callback", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import assert from "node:assert/strict";
      test("parent", async t => { await t.test("child", () => assert.equal(1, 1)); });
      test("returned subtest", t => t.test("child", () => assert.equal(1, 1)));
    `);

    expect(result.map(({ ruleId }) => ruleId)).not.toContain("VITEST-001");
  });

  it("requires the test to observe promises returned by synchronous helpers and excludes unexecuted generators", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import assert, { rejects as checkRejection } from "node:assert/strict";
      const check = () => checkRejection(Promise.reject(new Error("expected")));
      function forward(callback) { return callback(); }
      function* generator() { assert.ok(true); }
      test("observes rejection", () => check());
      test("floats rejection", () => { check(); });
      test("floats forwarded rejection", () => { forward(() => check()); });
      test("returns the generator", () => generator());
    `);

    expect(result.filter(({ ruleId }) => ruleId === "VITEST-001")).toHaveLength(3);
  });

  it("does not accept skipped, todo, shadowed, chained, or reassigned Node subtests", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import assert from "node:assert/strict";
      test("skipped child", async t => { await t.test.skip("child", () => assert.ok(true)); });
      test("todo child", async t => { await t.test("child", { todo: true }, () => assert.ok(true)); });
      test("shadowed context", async t => {
        { const t = { test() {} }; await t.test("child", () => assert.ok(true)); }
      });
      test("reassigned context", async t => { t = { test() {} }; await t.test("child", () => assert.ok(true)); });
      test("chained method", async t => { await t.child.test("child", () => assert.ok(true)); });
    `);

    expect(result.filter(({ ruleId }) => ruleId === "VITEST-001")).toHaveLength(5);
  });

  it("keeps assertions in unused, uninvoked, or shadowed helpers from satisfying the test", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import assert from "node:assert/strict";
      function unused() { assert.ok(true); }
      function doesNotInvoke(callback) { return callback; }
      function checked() { assert.ok(true); }
      test("unused helper", () => {});
      test("uninvoked callback", () => doesNotInvoke(() => assert.ok(true)));
      test("reassigned helper", () => { checked = () => {}; checked(); });
      test("shadowed helper", () => {
        const checked = () => {};
        checked();
      });
    `);

    expect(result.filter(({ ruleId }) => ruleId === "VITEST-001")).toHaveLength(4);
  });

  it("does not count a callback that runs conditionally or after an unconditional return", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import assert from "node:assert/strict";
      function maybe(callback) { if (enabled) callback(); }
      function afterReturn(callback) { return; callback(); }
      test("conditional callback", () => maybe(() => assert.ok(true)));
      test("unreachable callback", () => afterReturn(() => assert.ok(true)));
    `);

    expect(result.filter(({ ruleId }) => ruleId === "VITEST-001")).toHaveLength(2);
  });

  it("keeps catch-only, short-circuit, and mutable callback invocations unresolved", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import assert from "node:assert/strict";
      function catchOnly(callback) { try { throw new Error(); } catch { callback(); } }
      function shortCircuit(callback) { enabled && callback(); }
      function reassigned(callback) { callback = () => {}; callback(); }
      test("catch only", () => catchOnly(() => assert.ok(true)));
      test("short circuit", () => shortCircuit(() => assert.ok(true)));
      test("reassigned callback", () => reassigned(() => assert.ok(true)));
    `);

    expect(result.filter(({ ruleId }) => ruleId === "VITEST-001")).toHaveLength(3);
  });

  it("does not let a shadow in one test block a separate helper call", () => {
    const result = diagnostics(`
      import { test } from "node:test";
      import assert from "node:assert/strict";
      function check() { assert.ok(true); }
      test("local shadow", () => { { const check = () => {}; check(); } });
      test("unshadowed helper", () => check());
    `);

    expect(result.filter(({ ruleId }) => ruleId === "VITEST-001")).toHaveLength(1);
  });
});
