import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";

import { afterEach, describe, expect, it } from "vitest";

import libraryIntegrationCatalog from "@/domain/architecture/library-integration-catalog.json" with { type: "json" };
import { createConfig } from "../support/create-config.js";

const roots = [];

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-tanstack-eslint-settings-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
  fs.mkdirSync(path.join(root, "src/features/__fixtures__"), { recursive: true });
  return root;
}

function createRepoConfig(root, extra = {}) {
  return createConfig({
    config: {
      root,
      paths: {
        source: "src",
        features: "src/features",
        packages: null,
        tests: null,
      },
      typescript: { manifest: ["src/**/*.ts"], defaultProjectFiles: [] },
      ...extra,
      architecture: {
        version: 2,
        features: {
          orders: {
            extensions: { "backend-integration": true, "server-cache": true },
            decisions: { "server-cache-library": "tanstack-query" },
          },
        },
      },
    },
  });
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("TanStack Query ESLint settings", () => {
  it("injects resolved feature and repository roles while skipping invalid inventory names", () => {
    const root = createRoot();
    const config = createRepoConfig(root);
    const sourceConfig = config.find((entry) => entry.rules?.["local/library-integration-selected"]);
    const settings = sourceConfig.settings.repoatlas.libraryIntegrations[0];

    expect(settings.activeFeatures).toEqual(["orders"]);
    expect(settings.features.orders).toMatchObject({ active: true, value: "tanstack-query" });
    expect(settings.features.__fixtures__).toBeUndefined();
    expect(settings.repositoryNodes).toContainEqual(expect.objectContaining({
      path: "src/app",
      role: "composition",
    }));
    expect(settings.integration.packages.map(({ name, supportedMajor }) => [name, supportedMajor])).toEqual([
      ["@tanstack/query-core", 5],
      ["@tanstack/react-query", 5],
    ]);

    settings.integration.packages[0].name = "@example/mutated";
    settings.integration.packages[0].featureRoles.push("ui");
    settings.integration.packages[0].manifestFields[0] = "mutated";

    const nextConfig = createRepoConfig(root);
    const nextSettings = nextConfig.find((entry) => entry.rules?.["local/library-integration-selected"])
      .settings.repoatlas.libraryIntegrations[0];
    expect(libraryIntegrationCatalog.integrations["tanstack-query"].packages[0]).toMatchObject({
      name: "@tanstack/query-core",
      featureRoles: ["infrastructure", "composition"],
      manifestFields: ["dependencies", "peerDependencies", "optionalDependencies"],
    });
    expect(nextSettings.integration.packages[0]).toMatchObject({
      name: "@tanstack/query-core",
      featureRoles: ["infrastructure", "composition"],
      manifestFields: ["dependencies", "peerDependencies", "optionalDependencies"],
    });
  });
});


describe("official Query rules through createConfig", () => {
  it("limits recommended rules to selected features and app bootstrap, with type rules only in the typed manifest", async () => {
    const root = createRoot();
    const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createRepoConfig(root) });
    const configFor = (file) => eslint.calculateConfigForFile(path.join(root, file));
    const queryRule = "@tanstack/query/stable-query-client";
    expect((await configFor("src/features/orders/composition/orders.ts")).rules[queryRule]).toEqual([2]);
    expect((await configFor("src/app/providers/query.ts")).rules[queryRule]).toEqual([2]);
    expect((await configFor("src/features/billing/composition/billing.ts")).rules[queryRule]).toBeUndefined();
    expect((await configFor("src/shared/lib/helper.ts")).rules[queryRule]).toBeUndefined();
    expect((await configFor("src/features/orders/composition/orders.js")).rules["@tanstack/query/no-void-query-fn"]).toBeUndefined();
    expect((await configFor("src/features/orders/composition/orders.ts")).rules["@tanstack/query/no-void-query-fn"]).toEqual([2]);
  });

  it("honors registered rule severity, disabling and path exceptions in the integrated config", async () => {
    const root = createRoot();
    const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createRepoConfig(root, {
      rules: { "QUERY-001": false, "QUERY-003": { severity: "warning", exceptions: ["src/app/providers/legacy.js"] } },
    }) });
    const config = await eslint.calculateConfigForFile(path.join(root, "src/features/orders/composition/orders.js"));
    expect(config.rules["@tanstack/query/exhaustive-deps"]).toEqual([0]);
    expect(config.rules["@tanstack/query/stable-query-client"]).toEqual([1]);
    const excepted = await eslint.calculateConfigForFile(path.join(root, "src/app/providers/legacy.js"));
    expect(excepted.rules["@tanstack/query/stable-query-client"]).toEqual([0]);
    const [result] = await eslint.lintText('import { QueryClient } from "@tanstack/react-query"; export function Provider() { const client = new QueryClient(); return client; }',
      { filePath: path.join(root, "src/app/providers/provider.js") });
    expect(result.messages).toContainEqual(expect.objectContaining({ ruleId: "@tanstack/query/stable-query-client", severity: 1 }));
  });
});
