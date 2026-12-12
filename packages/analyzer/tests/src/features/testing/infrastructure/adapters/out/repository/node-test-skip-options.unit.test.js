import { expect, test } from "vitest";

import { analyzeTestQuality } from "#src/features/testing/infrastructure/adapters/out/repository/testing-quality.js";

function codes(source) {
  return analyzeTestQuality({
    source,
    runner: "node-test",
    file: "packages/example/tests/node-test.unit.test.js",
    root: "/repo",
  }).diagnostics.map(({ ruleId }) => ruleId);
}

test("Node test skip options distinguish definite, disabled, conditional, and absent callbacks", () => {
  const definite = codes(`
    import { test } from "node:test";
    import assert from "node:assert/strict";
    test("boolean skip", { skip: true }, () => assert.ok(true));
    test("message skip", { skip: "requires a service" }, () => assert.ok(true));
    test("empty skip message", { skip: "" }, () => assert.ok(true));
  `);
  expect(definite.filter((ruleId) => ruleId === "VITEST-019")).toHaveLength(3);

  const enabled = codes(`
    import { test } from "node:test";
    import assert from "node:assert/strict";
    test("explicitly enabled", { skip: false }, () => assert.ok(true));
  `);
  expect(enabled).not.toContain("VITEST-019");

  const conditional = codes(`
    import { test } from "node:test";
    import assert from "node:assert/strict";
    test("environment condition", { skip: !process.env.DATABASE_URL }, () => assert.ok(true));
  `);
  expect(conditional).not.toContain("VITEST-019");

  const todo = codes(`
    import { test } from "node:test";
    test.todo("documented todo");
  `);
  expect(todo).toContain("VITEST-019");

  const missingCallback = codes(`
    import { test } from "node:test";
    test("callback omitted", { skip: !process.env.DATABASE_URL });
  `);
  expect(missingCallback).toContain("VITEST-018");
  expect(missingCallback).not.toContain("VITEST-019");
});

test("Node test skip options use the active option position and the final statically known key", () => {
  const definite = codes(`
    import { test } from "node:test";
    import assert from "node:assert/strict";
    test("quoted key", { "skip": (true) }, () => assert.ok(true));
    test("computed key", { ["skip"]: !false }, () => assert.ok(true));
    test("spread before", { ...defaults, skip: true }, () => assert.ok(true));
    test("later duplicate", { skip: false, skip: true }, () => assert.ok(true));
    test("parenthesized options", ({ skip: true }), () => assert.ok(true));
  `);
  expect(definite.filter((ruleId) => ruleId === "VITEST-019")).toHaveLength(5);

  const conditional = codes(`
    import { test } from "node:test";
    import assert from "node:assert/strict";
    test("overridden by spread", { skip: true, ...options }, () => assert.ok(true));
    test("later duplicate", { skip: true, skip: false }, () => assert.ok(true));
    test("other option object", "works", { metadata: { skip: true } }, () => assert.ok(true));
    function register(undefined) { test("shadowed identifier", { skip: !undefined }, () => assert.ok(true)); }
  `);
  expect(conditional).not.toContain("VITEST-019");
});

test("Node test suites report statically definite skip options only", () => {
  const disabledSuite = codes(`
    import { describe, it } from "node:test";
    describe("disabled", { skip: true }, () => it("works", () => {}));
  `);
  expect(disabledSuite).toContain("VITEST-019");

  const conditionalSuite = codes(`
    import { describe, it } from "node:test";
    describe("environment condition", { skip: process.platform !== "linux" }, () => it("works", () => {}));
  `);
  expect(conditionalSuite).not.toContain("VITEST-019");
});
