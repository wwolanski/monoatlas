/*
 * @scenario-id monoatlas-analyzer-config-library-rule-settings
 * @targets package:analyzer
 * @scenario injects resolved feature and repository roles while skipping invalid inventory names
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: injects resolved feature and repository roles while skipping invalid inventory names
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterEach, describe, expect, it } from "vitest";

import libraryIntegrationCatalog from "#src/features/architecture/domain/library-integration-catalog.json" with { type: "json" };
import { eslintConfigForFile } from "#tests/support/eslint-config.js";
import { analyzeRepository } from "@monoatlas/analyzer";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";
import { createFixtureConfig } from "../../support/create-config.js";

const roots: string[] = [];

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-tanstack-eslint-settings-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
  fs.mkdirSync(path.join(root, "src/features/__fixtures__"), { recursive: true });
  return root;
}

function createRepoConfig(root: string, extra = {}) {
  return createFixtureConfig({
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
    type Settings = { libraryIntegrations: {
      activeFeatures: string[]; features: Record<string, unknown>; repositoryNodes: unknown[];
      integration: { packages: { name: string; supportedMajor: number; featureRoles: string[]; manifestFields: string[] }[] };
    }[] };
    const settings = (sourceConfig!.settings!.monoatlas as Settings).libraryIntegrations[0];

    expect(settings.activeFeatures).toEqual(["orders"]);
    expect(settings.features.orders).toMatchObject({ active: true, value: "tanstack-query" });
    expect(settings.features.__fixtures__).toBeUndefined();
    expect(settings.repositoryNodes).toContainEqual(expect.objectContaining({
      path: "src/app",
      role: "composition",
    }));
    expect(settings.integration.packages.map(({ name, supportedMajor }: { name: string; supportedMajor: number }) => [name, supportedMajor])).toEqual([
      ["@tanstack/query-core", 5],
      ["@tanstack/react-query", 5],
    ]);

    settings.integration.packages[0].name = "@example/mutated";
    settings.integration.packages[0].featureRoles.push("ui");
    settings.integration.packages[0].manifestFields[0] = "mutated";

    const nextConfig = createRepoConfig(root);
    const nextSettings = (nextConfig.find((entry) => entry.rules?.["local/library-integration-selected"])!.settings!.monoatlas as Settings).libraryIntegrations[0];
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
    const configFor = (file: string) => eslintConfigForFile(eslint, path.join(root, file));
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
    const config = await eslintConfigForFile(eslint, path.join(root, "src/features/orders/composition/orders.js"));
    expect(config.rules["@tanstack/query/exhaustive-deps"]).toEqual([0]);
    expect(config.rules["@tanstack/query/stable-query-client"]).toEqual([1]);
    const excepted = await eslintConfigForFile(eslint, path.join(root, "src/app/providers/legacy.js"));
    expect(excepted.rules["@tanstack/query/stable-query-client"]).toEqual([0]);
    const [result] = await eslint.lintText('import { QueryClient } from "@tanstack/react-query"; export function Provider() { const client = new QueryClient(); return client; }',
      { filePath: path.join(root, "src/app/providers/provider.js") });
    expect(result.messages).toContainEqual(expect.objectContaining({ ruleId: "@tanstack/query/stable-query-client", severity: 1 }));
  });

  it("does not configure the typed-only rule when the lint project is disabled", async () => {
    const root = createRoot();
    const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createRepoConfig(root, {
      typescript: { manifest: ["src/**/*.ts"], defaultProjectFiles: [], lintProject: null },
    }) });
    const filePath = path.join(root, "src/features/orders/composition/query.ts");
    const config = await eslintConfigForFile(eslint, filePath);
    expect(config.rules["@tanstack/query/no-void-query-fn"]).toBeUndefined();

    const [result] = await eslint.lintText([
      'import { useQuery } from "@tanstack/react-query";',
      'function Orders() {',
      '  useQuery({ queryKey: ["orders"], queryFn: (): void => undefined });',
      '  return null;',
      '}',
    ].join("\n"), { filePath });
    expect(result.messages.filter(({ fatal }) => fatal)).toEqual([]);
    expect(result.messages.filter(({ ruleId }) => ruleId === "@tanstack/query/no-void-query-fn")).toEqual([]);
  });

  it("attests QUERY-006 only for project files with typed parser services", { timeout: 30_000 }, async () => {
    const root = createRoot();
    fs.rmSync(path.join(root, "src/features/__fixtures__"), { recursive: true, force: true });
    const filePath = path.join(root, "src/features/orders/composition/query.ts");
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, [
      'import { useQuery } from "@tanstack/react-query";',
      'function Orders() {',
      '  useQuery({ queryKey: ["orders"], queryFn: (): void => undefined });',
      '  return null;',
      '}',
    ].join("\n"));
    fs.writeFileSync(path.join(root, "src/features/orders/composition/without-types.js"), [
      'import { useQuery } from "@tanstack/react-query";',
      'export function Orders() { return useQuery({ queryKey: ["orders"], queryFn: () => undefined }); }',
    ].join("\n"));
    const queryPackage = path.join(root, "node_modules/@tanstack/react-query");
    fs.mkdirSync(queryPackage, { recursive: true });
    fs.writeFileSync(path.join(queryPackage, "package.json"), JSON.stringify({
      name: "@tanstack/react-query", version: "5.0.0", main: "index.js", types: "index.d.ts",
    }));
    fs.writeFileSync(path.join(queryPackage, "index.js"), "exports.useQuery = () => undefined;\n");
    fs.writeFileSync(path.join(queryPackage, "index.d.ts"), "export declare function useQuery(options: { queryKey: readonly unknown[]; queryFn: () => void }): void;\n");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "query-lint-fixture", private: true }));
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }));

    const config = explicitFixtureConfig({
      paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: "tsconfig.json" },
      typescript: { manifest: ["src/**/*.ts"], defaultProjectFiles: [], lintProject: "tsconfig.json" },
      tools: { eslint: { enabled: true }, typecheck: { enabled: false }, knip: { enabled: false } },
      architecture: {
        version: 2,
        features: { orders: {
          extensions: { "backend-integration": true, "server-cache": true },
          decisions: { "server-cache-library": "tanstack-query" },
        } },
      },
    });
    fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));

    const result = await analyzeRepository({ root, command: "lint" });
    expect(result.errors).toEqual([]);
    const ownerCoverage = (result.coverage!.owners as { owner: { applicationId?: string }; records: { ruleId?: string; scope: { paths: string[] } }[] }[]).find(({ owner }) => owner.applicationId === "client");
    expect(ownerCoverage).toMatchObject({ selected: true, status: "selected" });
    const typedRecords = ownerCoverage!.records.filter(({ ruleId }) => ruleId === "QUERY-006");
    expect(typedRecords.flatMap(({ scope }) => scope.paths)).toEqual(["src/features/orders/composition/query.ts"]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "QUERY-006").map(({ location }) => location?.file))
      .toEqual(["src/features/orders/composition/query.ts"]);
    expect(ownerCoverage!.records).toContainEqual(expect.objectContaining({
      executor: expect.objectContaining({ rule: "eslint" }), status: "completed",
      scope: expect.objectContaining({ coverage: "observed" }),
    }));
  });
});
