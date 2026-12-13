/*
 * @scenario-id monoatlas-analyzer-vitest-verified-assertion-helpers
 * @targets package:analyzer
 * @scenario accepts only locally verified Vitest assertion helpers.
 * @flow Build the package Vitest ESLint configuration → lint helper and non-helper cases → inspect VITEST-001 results.
 * @expect The analyzer reports the verified result: only tests with verified assertion helpers pass.
 */

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { createVitestEslintConfigs } from "#src/features/analysis/infrastructure/eslint/vitest-eslint-config.js";

const root = process.cwd();
const file = "packages/analyzer/tests/integration/config/verified-assertion.unit.test.js";

const config = createVitestEslintConfigs({
  paths: { packages: "packages" },
  testing: { packages: [{ path: "packages/analyzer", tests: "tests", source: "src", environment: "node", coverage: "none" }] },
  root,
});

async function lint(source: string) {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: config as ESLint.Options["overrideConfig"] });
  const [result] = await eslint.lintText(source, { filePath: `${root}/${file}` });
  return result.messages.filter(({ ruleId }) => ruleId === "vitest/expect-expect");
}

describe("package Vitest assertion helpers", () => {
  it("accepts an imported helper only when its implementation contains a Vitest assertion", async () => {
    const messages = await lint([
      'import { test } from "vitest";',
      'import { expectRegistryRule } from "#tests/support/registry-rule.js";',
      'test("checks the registry contract", () => { expectRegistryRule({}, {}); });',
    ].join("\n"));

    expect(messages).toEqual([]);
  });

  it("still reports tests with an unused verified helper or a local fake helper", async () => {
    const unused = await lint([
      'import { test } from "vitest";',
      'import { expectRegistryRule } from "#tests/support/registry-rule.js";',
      'test("does not run the helper", () => { void expectRegistryRule; });',
    ].join("\n"));
    const fake = await lint([
      'import { test } from "vitest";',
      'function checkRegistry() { return true; }',
      'test("calls a helper without assertions", () => { checkRegistry(); });',
    ].join("\n"));

    expect(unused).toHaveLength(1);
    expect(fake).toHaveLength(1);
  });

  it("matches verified helper names with case sensitivity", async () => {
    const messages = await lint([
      'import { test, expect } from "vitest";',
      'function checkResult() {}',
      'function CheckResult() { expect(true).toBe(true); }',
      'test("calls the verified helper", () => { CheckResult(); });',
      'test("does not accept a differently cased call", () => { checkResult(); });',
      'test("does not accept a property of the helper", () => { CheckResult.fake(); });',
      'function check$Result() { expect(true).toBe(true); }',
      'test("calls a helper with a dollar sign", () => { check$Result(); });',
    ].join("\n"));

    expect(messages.map(({ line, message }) => [line, message])).toEqual([
      [5, "Test has no assertions"],
      [6, "Test has no assertions"],
    ]);
  });
});
