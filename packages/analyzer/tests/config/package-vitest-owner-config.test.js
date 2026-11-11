import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { createConfig } from "../support/create-config.js";
import { explicitFixtureConfig } from "../support/explicit-fixture-config.js";
import { repositoryConfigurationCatalog } from "@repoatlas/analyzer/architecture";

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
        layers: structuredClone(repositoryConfigurationCatalog.packageLayers),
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
    const selected = await eslint.calculateConfigForFile(path.join(root, "modules/domain/checks/domain.test.ts"));
    const unselected = await eslint.calculateConfigForFile(path.join(root, "modules/storage/specs/storage.test.ts"));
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
    const configured = await eslint.calculateConfigForFile(path.join(root, "modules/catalog/code/index.ts"));
    expect(configured.plugins).not.toHaveProperty("vitest");
  });
});
