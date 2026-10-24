import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { createConfig } from "../support/create-config.js";
import { createVitestEslintConfigs, vitestEslintPlugin } from "@/infrastructure/eslint/vitest-eslint-config.js";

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
  return createConfig({
    config: {
      root: process.cwd(),
      applications: { client: { kind: "react-client", root: "client", testing: clientTesting } },
      paths: { packages: authoredPaths.packages ?? null, tsconfig: authoredPaths.tsconfig ?? paths.tsconfig },
      testing: { packages: authoredTesting.packages ?? null },
      typescript: { manifest: [], defaultProjectFiles: [] },
      ...rest,
    },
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
  it("derives ownership for direct createConfig consumers and package test helpers", () => {
    const configs = vitestConfig({
      paths: { ...paths, packages: "packages" },
      testing: { client: {}, packages: [{ path: "packages/money", tests: "checks" }] },
    });
    const settings = configs.find((entry) => entry.settings?.repoatlas?.testing)?.settings.repoatlas.testing;
    expect(settings.roots).toEqual(expect.arrayContaining([
      { path: "client/tests/features", ownership: "mirrored" },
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
      files: ["client/tests/**/*.{test,spec}.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"],
      ignores: ["client/tests/e2e/**", "**/node_modules/**", "**/dist/**"],
    });
    expect(configs[0].plugins.vitest).toBe(vitestEslintPlugin);
    expect(configs[0].languageOptions).toBeUndefined();
  });

  it("recognizes focused tests imported under an alias", async () => {
    const messages = await lint(
      "client/tests/features/orders/order.test.ts",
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
      "client/tests/e2e/checkout.test.ts",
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
          exceptions: ["client/tests/features/orders/order.test.ts"],
        },
      },
    });
    const source = [
      'import { test as scenario, expect } from "vitest";',
      'scenario("active", () => { expect(true).toBe(true); });',
      'scenario.only("focused", () => { expect(true).toBe(true); });',
    ].join("\n");
    const warning = await lint("client/tests/features/orders/other.test.ts", source, configured);
    const excepted = await lint("client/tests/features/orders/order.test.ts", source, configured);

    expect(warning).toContainEqual(expect.objectContaining({
      ruleId: "vitest/no-focused-tests",
      severity: 1,
    }));
    expect(excepted).not.toContainEqual(expect.objectContaining({
      ruleId: "vitest/no-focused-tests",
    }));
  });

  it("does not enable Vitest rules when the client runner is absent", async () => {
    const config = vitestConfig({ testing: {} });
    const messages = await lint(
      "client/tests/features/orders/order.test.ts",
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
