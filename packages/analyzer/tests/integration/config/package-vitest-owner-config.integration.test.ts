/*
 * @scenario-id monoatlas-analyzer-config-package-vitest-owner-config
 * @targets package:analyzer
 * @scenario resolves only the selected managed test plan against global package paths
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: resolves only the selected managed test plan against global package paths
 */

import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { eslintConfigForFile } from "#tests/support/eslint-config.js";
import { repositoryConfigurationCatalog } from "@monoatlas/analyzer/architecture";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";
import { createConfig } from "../../support/create-config.js";

function packageTestingFixture() {
  const config = explicitFixtureConfig({
    applicationRoot: ".",
    paths: { packages: "modules" },
    testing: {
      packages: [
        { path: "modules/domain", source: "code", tests: "checks" },
        { path: "modules/storage", source: "lib", tests: "specs" },
      ],
    },
  });
  for (const id of ["domain", "storage", "catalog"]) {
    const root = `modules/${id}`;
    config.workspaces[id] = { root, manifest: `${root}/package.json` };
    config.packages[id] = {
      workspaceId: id,
      name: `@fixture/${id}`,
      capabilities: ["node"],
      policy: {
        enabled: true,
        layout: "layered",
        layers: structuredClone((repositoryConfigurationCatalog.packageLayers as Record<"domain" | "application" | "infrastructure" | "composition" | "ui", string>)),
        sourceEntrypoints: [],
        allowedDependencies: null,
        enforcePublicImports: true,
        typeLocality: true,
      },
    };
  }
  return config;
}

describe("package owner Vitest ESLint config", () => {
  it("resolves only the selected managed test plan against global package paths", async () => {
    const root = process.cwd();
    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: createConfig({ config: packageTestingFixture(), packageId: "domain", root }),
    });
    const selected = await eslintConfigForFile(eslint, path.join(root, "modules/domain/checks/src/code/domain.unit.test.ts"));
    const unselected = await eslintConfigForFile(eslint, path.join(root, "modules/storage/specs/src/lib/storage.unit.test.ts"));
    expect(selected.plugins).toHaveProperty("vitest");
    expect(selected.rules["vitest/no-focused-tests"]).toBeDefined();
    expect(unselected.plugins).not.toHaveProperty("vitest");
  });

  it("allows a package owner with no managed test plan", async () => {
    const root = process.cwd();
    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: createConfig({ config: packageTestingFixture(), packageId: "catalog", root }),
    });
    const configured = await eslintConfigForFile(eslint, path.join(root, "modules/catalog/code/index.ts"));
    expect(configured.plugins).not.toHaveProperty("vitest");
  });
});
