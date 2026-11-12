/*
 * @scenario-id repoatlas-analyzer-config-vitest-eslint-config
 * @targets package:analyzer
 * @scenario reports independent public severities through the real ESLint API
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: reports independent public severities through the real ESLint API
 */

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { createConfig } from "../../support/create-config.js";
import { createVitestEslintConfigs, vitestEslintPlugin } from "@/infrastructure/eslint/vitest-eslint-config.js";
import { lintMessageRegistry } from "@/domain/rules/registry/index.js";
import { lintDiagnostics } from "@/infrastructure/eslint/lint-diagnostics.js";

const paths = {
  source: "client/src",
  features: "client/src/features",
  packages: null,
  tests: "client/tests",
  tsconfig: "tsconfig.json",
};

function vitestConfig(overrides = {}) {
  const { testing: authoredTesting = { client: { runner: "vitest" } }, paths: authoredPaths = {}, ...rest } = overrides;
  const clientTesting = authoredTesting.client ?? null;
  const roots = authoredTesting.roots ?? [
    ...(clientTesting ? [{ path: "client/tests/src/features", ownership: "mirrored" }] : []),
    ...(authoredTesting.packages ?? []).map((pkg) => ({ path: `${pkg.path}/${pkg.tests}`, ownership: "external" })),
  ];
  return createConfig({
    config: {
      root: process.cwd(),
      applications: { client: { kind: "react-client", root: "client", testing: clientTesting } },
      paths: { packages: authoredPaths.packages ?? null, tsconfig: authoredPaths.tsconfig ?? paths.tsconfig },
      testing: { packages: authoredTesting.packages ?? null, roots },
      typescript: { manifest: [], defaultProjectFiles: [] },
      ...rest,
    },
  });
}

function mappedVitestConfig(ruleControls = {}) {
  return createVitestEslintConfigs({
    paths,
    testing: { client: { runner: "vitest" } },
    ruleControls,
    root: process.cwd(),
  });
}

async function lint(filePath, source, config) {
  const eslint = new ESLint({
    cwd: process.cwd(),
    overrideConfigFile: true,
    overrideConfig: config,
  });
  const [result] = await eslint.lintText(source, { filePath: `${process.cwd()}/${filePath}` });
  return result.messages;
}

describe("createVitestEslintConfigs", () => {
  it("reports independent public severities through the real ESLint API", async () => {
    const messages = await lint("client/tests/src/features/orders/severity.unit.test.ts",
      'import { test } from "vitest"; test("missing callback"); test.skip("disabled", () => {});',
      vitestConfig({ rules: { "VITEST-018": { severity: "error" }, "VITEST-019": { severity: "warning" } } }));
    expect(messages).toContainEqual(expect.objectContaining({ messageId: "VITEST-018::missingFunction", severity: 2 }));
    expect(messages).toContainEqual(expect.objectContaining({ messageId: "VITEST-019::disabledTest", severity: 1 }));
    expect(messages.filter(({ messageId }) => messageId === "VITEST-018::missingFunction")).toHaveLength(1);
    expect(messages.filter(({ messageId }) => messageId === "VITEST-019::disabledTest")).toHaveLength(1);
  });

  it("derives ownership for direct createConfig consumers and package test helpers", () => {
    const configs = vitestConfig({
      paths: { ...paths, packages: "packages" },
      testing: { client: {}, packages: [{ path: "packages/money", tests: "checks" }] },
    });
    const settings = configs.find((entry) => entry.settings?.repoatlas?.testing)?.settings.repoatlas.testing;
    expect(settings.roots).toEqual(expect.arrayContaining([
      { path: "client/tests/src/features", ownership: "mirrored" },
      { path: "packages/money/checks", ownership: "external" },
    ]));
    expect(configs).toContainEqual(expect.objectContaining({
      name: "repoatlas/vitest/packages/money/checks",
    }));
  });

  it("enables the recommended preset only for configured Vitest test files", () => {
    expect(createVitestEslintConfigs({ paths, testing: {} })).toEqual([]);

    const configs = createVitestEslintConfigs({
      paths,
      testing: { client: { runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "v8" } },
    });
    expect(configs).toHaveLength(1);
    expect(configs[0]).toMatchObject({
      name: "repoatlas/vitest/client/tests",
      files: ["client/tests/**/*.{unit,integration,e2e}.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"],
      ignores: ["client/tests/e2e/**", "**/node_modules/**", "**/dist/**"],
    });
    expect(configs[0].plugins.vitest).not.toBe(vitestEslintPlugin);
    expect(configs[0].plugins.vitest.rules["valid-title"].meta.messages["VITEST-027::emptyTitle"]).toBe("{{repoatlasMessage}}");
    expect(configs[0].languageOptions).toBeUndefined();
  });

  it("recognizes focused tests imported under an alias", async () => {
    const messages = await lint(
      "client/tests/src/features/orders/order.unit.test.ts",
      [
        'import { test as scenario } from "vitest";',
        'scenario.only("loads an order", () => {});',
      ].join("\n"),
      vitestConfig(),
    );

    expect(messages).toContainEqual(expect.objectContaining({
      ruleId: "vitest/no-focused-tests",
    }));
  });

  it("excludes Playwright files below the test root", async () => {
    const messages = await lint(
      "client/tests/e2e/checkout.e2e.test.ts",
      [
        'import { test } from "@playwright/test";',
        'test.only("checkout", async () => {});',
      ].join("\n"),
      vitestConfig(),
    );

    expect(messages).not.toContainEqual(expect.objectContaining({
      ruleId: "vitest/no-focused-tests",
    }));
  });

  it("honors RepoAtlas severity controls and file exceptions", async () => {
    const configured = vitestConfig({
      rules: {
        "VITEST-005": {
          severity: "warning",
          exceptions: ["client/tests/src/features/orders/order.unit.test.ts"],
        },
      },
    });
    const source = [
      'import { test as scenario, expect } from "vitest";',
      'scenario("active", () => { expect(true).toBe(true); });',
      'scenario.only("focused", () => { expect(true).toBe(true); });',
    ].join("\n");
    const warning = await lint("client/tests/src/features/orders/other.unit.test.ts", source, configured);
    const excepted = await lint("client/tests/src/features/orders/order.unit.test.ts", source, configured);

    expect(warning).toContainEqual(expect.objectContaining({
      ruleId: "vitest/no-focused-tests",
      severity: 1,
    }));
    expect(excepted).not.toContainEqual(expect.objectContaining({
      ruleId: "vitest/no-focused-tests",
    }));
  });

  it("controls missing callbacks and disabled tests independently on their shared provider rule", async () => {
    const configured = mappedVitestConfig({
      "VITEST-018": { enabled: false },
      "VITEST-019": { severity: "warning", exceptions: ["client/tests/src/features/orders/excepted.unit.test.ts"] },
    });
    const source = 'import { test } from "vitest"; test.skip("missing"); test.skip("pending", () => {});';
    const ordinary = await lint("client/tests/src/features/orders/ordinary.unit.test.ts", source, configured);
    const excepted = await lint("client/tests/src/features/orders/excepted.unit.test.ts", source, configured);

    expect(ordinary).toContainEqual(expect.objectContaining({
      ruleId: "vitest/no-disabled-tests",
      messageId: "VITEST-019::disabledTest",
      severity: 1,
    }));
    expect(ordinary).not.toContainEqual(expect.objectContaining({ messageId: "VITEST-018::missingFunction" }));
    expect(excepted).not.toContainEqual(expect.objectContaining({ messageId: "VITEST-019::disabledTest" }));
  });

  it("applies configured severity after routing a provider message to its public ID", () => {
    const diagnostics = lintDiagnostics([{
      filePath: `${process.cwd()}/client/tests/src/features/orders/example.unit.test.ts`,
      messages: [{
        ruleId: "vitest/no-disabled-tests",
        messageId: "VITEST-019::disabledTest",
        severity: 1,
        message: "Disabled test",
        line: 1,
        column: 1,
      }],
    }], {
      kind: "eslint",
      root: process.cwd(),
      registry: lintMessageRegistry,
      ruleControls: { "VITEST-019": { severity: "error" } },
    });

    expect(diagnostics).toEqual([expect.objectContaining({
      ruleId: "VITEST-019",
      severity: "error",
      evidence: expect.objectContaining({ messageId: "VITEST-019::disabledTest" }),
    })]);
  });

  it("keeps autofixes owned by other title requirements when one mapped requirement is disabled", async () => {
    const config = mappedVitestConfig({ "VITEST-028": { enabled: false } });
    const eslint = new ESLint({
      cwd: process.cwd(),
      overrideConfigFile: true,
      overrideConfig: config,
      fix: true,
    });
    const [result] = await eslint.lintText(
      'import { expect, test } from "vitest"; test("it still works ", () => { expect(true).toBe(true); });',
      { filePath: `${process.cwd()}/client/tests/src/features/orders/title.unit.test.ts` },
    );

    expect(result.output).toContain('test("it still works"');
    expect(result.output).not.toContain('test("still works"');
    expect(result.messages).toEqual([]);
  });

  it("does not enable Vitest rules when the client runner is absent", async () => {
    const config = vitestConfig({ testing: {} });
    const messages = await lint(
      "client/tests/src/features/orders/order.unit.test.ts",
      'import { test } from "vitest"; test.only("focused", () => {});',
      config,
    );

    expect(messages).not.toContainEqual(expect.objectContaining({
      ruleId: "vitest/no-focused-tests",
    }));
  });

  it("rejects an unsupported client runner instead of silently disabling checks", () => {
    expect(() => createVitestEslintConfigs({
      paths,
      testing: { client: { runner: "none" } },
    })).toThrow("Unsupported testing.client.runner");
  });
});
