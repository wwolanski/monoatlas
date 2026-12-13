/*
 * @scenario-id monoatlas-analyzer-package-boundary-owner-context
 * @targets package:analyzer
 * @scenario resolves cross-package policy against every declared package while keeping ESLint controls owner-scoped
 * @flow Resolve the selected package ESLint config → lint its package source imports → inspect target policy and scope.
 * @expect The selected package allowlist applies to declared package targets, with no unrelated owner configuration leakage.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { repositoryConfigurationCatalog } from "@monoatlas/analyzer/architecture";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";
import { createConfig } from "../../support/create-config.js";

function packagePolicy(allowedDependencies: readonly string[]) {
  return {
    enabled: true,
    layout: "flat" as const,
    layers: structuredClone((repositoryConfigurationCatalog.packageLayers as Record<"domain" | "application" | "infrastructure" | "composition" | "ui", string>)),
    sourceEntrypoints: [],
    allowedDependencies: [...allowedDependencies],
    enforcePublicImports: true,
    typeLocality: false,
  };
}

function packageFixture(root: string, alphaAllowed: string[]) {
  const config = explicitFixtureConfig({ applicationRoot: ".", paths: { packages: "modules" } });
  for (const [id, packageRoot, name, allowedDependencies] of [
    ["alpha", "modules/alpha", "@fixture/alpha", alphaAllowed],
    ["beta", "libs/beta", "@fixture/beta", []],
    ["gamma", "vendor/gamma", "@fixture/gamma", ["@fixture/beta"]],
  ] as const) {
    config.workspaces[id] = { root: packageRoot, manifest: `${packageRoot}/package.json` };
    config.packages[id] = {
      workspaceId: id,
      name,
      capabilities: ["node"],
      policy: packagePolicy(allowedDependencies),
    };
    fs.mkdirSync(path.join(root, packageRoot, "src"), { recursive: true });
    fs.writeFileSync(path.join(root, packageRoot, "package.json"), JSON.stringify({
      name,
      version: "1.0.0",
      type: "module",
      exports: { ".": "./src/index.mjs" },
    }));
    fs.writeFileSync(path.join(root, packageRoot, "src/index.mjs"), "export const value = true;\n");
  }
  return config;
}

async function lintSelectedAlpha(root: string, config: ReturnType<typeof packageFixture>) {
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: createConfig({ config, packageId: "alpha", root }),
  });
  return eslint.lintFiles([
    "modules/alpha/src/use-beta.mjs",
    "modules/alpha/src/use-gamma.mjs",
  ]);
}

describe("selected package ESLint dependency context", () => {
  it("resolves all declared package targets while preserving the selected source allowlist and lint scope", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-eslint-context-"));
    try {
      const initial = packageFixture(root, []);
      fs.writeFileSync(path.join(root, "modules/alpha/src/use-beta.mjs"),
        'import { value } from "@fixture/beta";\nexport { value };\n');
      fs.writeFileSync(path.join(root, "modules/alpha/src/use-gamma.mjs"),
        'import { value } from "@fixture/gamma";\nexport { value };\n');
      const packageConfig = createConfig({ config: initial, packageId: "alpha", root });
      const packageRule = packageConfig.find((entry) => entry.rules?.["local/allowed-package-dependencies"]);
      expect(packageRule!.files).toContain("modules/alpha/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}");
      expect(packageRule!.files!.some((pattern) => pattern.includes("libs/beta") || pattern.includes("vendor/gamma"))).toBe(false);

      const denied = await lintSelectedAlpha(root, initial);
      expect(denied.flatMap(({ messages }) => messages).filter(({ ruleId }) => ruleId === "local/allowed-package-dependencies"))
        .toHaveLength(2);

      const allowedConfig = packageFixture(root, ["@fixture/beta"]);
      const allowed = await lintSelectedAlpha(root, allowedConfig);
      const dependencyFindings = allowed.flatMap(({ filePath, messages }) => messages
        .filter(({ ruleId }) => ruleId === "local/allowed-package-dependencies").map((message) => ({ filePath, ...message })));
      expect(dependencyFindings.map(({ filePath, message }) => [path.relative(root, filePath), message])).toEqual([[
        "modules/alpha/src/use-gamma.mjs",
        "BOUNDARY-018: @fixture/alpha depends on @fixture/gamma, which is outside its allowed package dependencies.\n" +
          "Reason: This package declares an explicit dependency allowlist in architecture.decisions.allowed-dependencies.\n" +
          "Fix: Move the required contract to an allowed package, or update architecture.decisions.allowed-dependencies when the architecture intentionally permits this dependency.",
      ]]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
