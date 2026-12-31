import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkClientTesting } from "#src/features/analysis/composition/operations/client-testing.js";
import { projectOwnerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { createClientTestingSeed } from "#src/features/seed/domain/generation/client-testing-seed.js";
import type { ClientDesign, SourceEntry } from "#src/features/seed/domain/generation/generation-model.types.js";
import { createScaffoldConfig } from "#src/features/seed/infrastructure/generation/discovered-tooling.js";
import { createSeedDesign, createSeedProject, resolveClientTesting, resolvePackageTesting } from "@monoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@monoatlas/analyzer/config";

import { explicitFixtureConfig } from "../../../../../../../../tests/support/explicit-fixture-config.js";
import { readMutableRepositoryConfig } from "../../../../../support/read-mutable-repository-config.js";

const paths = { source: "client/src", features: "client/src/features", tests: "client/tests", packages: "packages" };
type FixtureInput = Parameters<typeof explicitFixtureConfig>[0];
type SeedDesignInput = Parameters<typeof createSeedDesign>[0];
type FixtureConfig = ReturnType<typeof explicitFixtureConfig>;

const resolve = (input: FixtureInput) => resolveRepositoryConfig(explicitFixtureConfig(input), process.cwd());
const roots: string[] = [];
const parseConfig = (source: string) => readMutableRepositoryConfig(source);

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseJsonObject(source: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(source);
  if (!record(parsed)) throw new TypeError("Expected a JSON object in generated package manifest.");
  return parsed;
}

function clientDesign(options: SeedDesignInput = {}): ClientDesign {
  const authored = createSeedDesign({ ...options, paths: { packages: "packages", ...options.paths } });
  const { architecture } = projectOwnerArchitecture("react-client", authored.architecture);
  return {
    paths: authored.paths,
    applications: authored.applications,
    selection: authored.selection,
    architecture,
    featureNames: Object.keys(authored.architecture.features),
    runtime: options.runtime ?? "react-vite",
  };
}

function sourceEntry(nodeId: string, owner: string, path: string): SourceEntry {
  return {
    nodeId, owner, path, kind: "file", role: "domain", module: "example",
    description: "Fixture source entry", open: false, required: false, rules: [], coverage: "guidance",
    contentKind: "example", reason: { code: "fixture", message: "Fixture source entry" }, provenance: [],
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function scaffoldLayout() {
  return { source: "src", features: "src/features", packages: null, tests: null, testRoots: [],
    typescriptProjects: [], typescriptManifest: [], workspaceDirectories: [], frontendRoot: ".",
    usesFallbackTsconfig: true, primaryTsconfig: ".monoatlas/tsconfig.json" };
}

describe("application and package testing contracts", () => {
  it("generates the supported jsdom dependency for a clean client install", () => {
    const project = createSeedProject(createSeedDesign());
    const manifestEntry = project.entries.find((entry) => entry.path === "client/package.json");
    if (!manifestEntry?.content) throw new Error("Expected generated client package manifest.");
    expect(parseJsonObject(manifestEntry.content).devDependencies).toMatchObject({ jsdom: "27.4.0" });
    expect(parseJsonObject(manifestEntry.content).devDependencies).not.toHaveProperty("parse5");
  });

  it("requires user-event only when an owned test imports it", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-client-testing-user-event-"));
    roots.push(root);
    const clientPaths = { source: "client/src", features: "client/src/features", tests: "client/tests", packages: "packages" };
    const plan = resolveClientTesting(clientPaths);
    const dependencies = { ...plan.dependencies };
    delete dependencies["@testing-library/user-event"];
    fs.mkdirSync(path.join(root, "client/tests/src/features/orders/ui/components"), { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ devDependencies: dependencies }));
    fs.writeFileSync(path.join(root, plan.configFile), "export {};\n");
    fs.mkdirSync(path.dirname(path.join(root, plan.setupFile)), { recursive: true });
    fs.writeFileSync(path.join(root, plan.setupFile), "export {};\n");

    const userEventFindings = () => checkClientTesting({ root, paths: clientPaths, testing: { client: {} } })
      .filter(({ ruleId, message }) => ruleId === "DEPS-008" && message.includes("@testing-library/user-event"));
    expect(userEventFindings()).toEqual([]);

    fs.writeFileSync(path.join(root, "client/tests/src/features/orders/ui/components/orders.unit.test.tsx"),
      'import userEvent from "@testing-library/user-event";\nvoid userEvent;\n');
    expect(userEventFindings()).toHaveLength(1);
  });

  it("leaves testless React adoption unmanaged until explicit test intent exists", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-discovered-testing-"));
    roots.push(root);
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "*", "react-dom": "*" } }));
    fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/index.js"), "export {};");

    const testless = parseConfig(createScaffoldConfig(scaffoldLayout(), root));
    expect(testless.applications.defaultclient.testing).toBeNull();
    expect(testless.testingSystem).toMatchObject({ convention: "owner-mirror/v1", suites: [], gates: [] });
    expect(testless.testingSystem?.owners).toEqual([expect.objectContaining({ owner: "application:defaultclient",
      sourceRoots: ["src"], testRoot: "tests", management: "unmanaged", reason: expect.stringContaining("review this owner") })]);
    const resolvedTestless = resolveRepositoryConfig(testless, root);
    expect(resolvedTestless.model.applications[0].testing).toBeNull();
    expect(resolvedTestless.testingSystem?.owners[0]?.management).toBe("unmanaged");
    expect(checkClientTesting({ root, paths: { source: "src", features: "src/features", tests: "tests" },
      testing: {}, testingSystem: testless.testingSystem })).toEqual([]);

    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      dependencies: { react: "*", "react-dom": "*" }, scripts: { test: "vitest run" },
    }));
    const intended = parseConfig(createScaffoldConfig(scaffoldLayout(), root));
    expect(intended.applications.defaultclient.testing).toMatchObject({ runner: "vitest", coverage: "v8" });
    expect(intended.testingSystem).toMatchObject({ suites: [], gates: [] });
    const explicitDiagnostics = checkClientTesting({ root, paths: { source: "src", features: "src/features", tests: "tests" },
      testing: { client: intended.applications.defaultclient.testing }, testingSystem: intended.testingSystem });
    expect(explicitDiagnostics.map(({ ruleId }) => ruleId)).toEqual(expect.arrayContaining(["TEST-007", "DEPS-012"]));

    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      dependencies: { react: "*", "react-dom": "*" }, scripts: { test: "node --test" },
    }));
    fs.writeFileSync(path.join(root, "src/features/orders/orders.unit.test.js"),
      'import test from "node:test"; test("node test intent", () => {});');
    expect(parseConfig(createScaffoldConfig(scaffoldLayout(), root)).applications.defaultclient.testing).toBeNull();

    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      dependencies: { react: "*", "react-dom": "*" }, scripts: { "test:e2e": "playwright test" },
    }));
    fs.writeFileSync(path.join(root, "src/features/orders/orders.e2e.test.js"),
      'import { test } from "@playwright/test"; test("browser intent", () => {});');
    expect(parseConfig(createScaffoldConfig(scaffoldLayout(), root)).applications.defaultclient.testing).toBeNull();

    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "*", "react-dom": "*" } }));
    fs.writeFileSync(path.join(root, "src/features/orders/orders.unit.test.js"),
      'import { describe, it } from "vitest"; describe("Vitest intent", () => it("registers", () => {}));');
    expect(parseConfig(createScaffoldConfig(scaffoldLayout(), root)).applications.defaultclient.testing)
      .toMatchObject({ runner: "vitest" });
  });

  it("keeps tests with the application and preserves renamed source responsibilities", () => {
    const design = createSeedDesign();
    expect(design.paths.tests).toBe("client/tests");
    const plan = resolveClientTesting({ ...paths, features: "client/src/modules" });
    expect(plan).toMatchObject({ root: "client/tests", featureRoot: "client/tests/src/modules", e2eRoot: "client/tests/e2e", setupFile: "client/tests/setup.ts" });
    expect(plan.exclude).toContain("client/tests/e2e/**");
    expect(createSeedDesign({ applications: { client: { kind: "react-client", root: "apps/dashboard" } } }).paths.tests)
      .toBe("apps/dashboard/tests");
  });

  it("normalizes mirrored ownership from the same client contract used by the generator", () => {
    const config = resolve({ applications: { client: { kind: "react-client", root: "client", testing: {} } },
      paths: { packages: "packages" } });
    expect(config.model.applications[0].testing).toMatchObject({ runner: "vitest", environment: "jsdom", layout: "mirrored", coverage: "v8" });
    expect(config.model.applications[0].paths.tests).toBe("client/tests");
    expect(resolve({ applications: { client: { kind: "react-client", root: "client" } },
      paths: { packages: "packages" } }).model.applications[0].testing).toBeNull();
  });

  it("generates runnable examples for custom paths, layers and composed state", () => {
    const project = createSeedProject(createSeedDesign({ applications: { client: { kind: "react-client", root: "web" } },
      selection: { starters: true, examples: [] },
      featureNames: ["billing"], architecture: { layers: { domain: "business", ui: "ui" }, extensions: { "ui-state": true } } }));
    const files = Object.fromEntries(project.entries.filter((entry) => entry.kind === "file").map((entry) => [entry.path, entry.content]));
    expect(files["web/tests/src/features/billing/business/greeting.unit.test.ts"]).toContain("@/features/billing/business/greeting.js");
    expect(files["web/tests/src/features/billing/ui/components/greeting-form.unit.test.tsx"]).toContain("FeatureUiStateScope");
    expect(files["web/tests/e2e/application-smoke.e2e.test.ts"]).toContain("@scenario-id client-browser-application-shell");
    expect(files["web/tests/e2e/application-smoke.e2e.test.ts"]).toContain("@targets application:client");
    expect(files["web/vitest.config.js"]).toContain('"tests/e2e/**"');
    expect(files["web/playwright.config.js"]).toContain('"./tests/e2e"');
    expect(parseJsonObject(files["web/package.json"]!).scripts).toMatchObject({ test: "vitest run --config vitest.config.js", "test:e2e": "playwright test" });
  });

  it("keeps package tests independent from React and permits an explicit DOM environment", () => {
    const node = resolvePackageTesting(paths, { path: "packages/money" });
    expect(node).toMatchObject({ root: "packages/money/tests", source: "packages/money/src", environment: "node", setupFile: null, manifest: "packages/money/package.json" });
    expect(Object.keys(node.dependencies)).toEqual(["vitest", "@vitest/coverage-v8"]);
    expect(node.commands).not.toHaveProperty("e2e");
    const dom = resolvePackageTesting(paths, { path: "packages/ui", environment: "jsdom", coverage: "none" });
    expect(dom.dependencies).toHaveProperty("@testing-library/react");
    expect(dom.dependencies).not.toHaveProperty("@vitest/coverage-v8");
    expect(dom.commands).not.toHaveProperty("coverage");
    expect(dom.setupFile).toBe("packages/ui/tests/setup.ts");
    const config = resolve({ paths, testing: { packages: [{ path: "packages/money" }] } });
    expect(config.tooling.testing).toMatchObject({ packages: [{ environment: "node" }] });
  });

  it("does not emit coverage tooling when adoption selects none", () => {
    const generated = createClientTestingSeed(clientDesign(), [], { coverage: "none" });
    expect(generated.files["vitest.config.js"]).not.toContain('provider: "v8"');
    expect(generated.plan.dependencies).not.toHaveProperty("@vitest/coverage-v8");
    expect(generated.plan.commands).not.toHaveProperty("coverage");
  });

  it("generates an owner-mirrored stock reservation unit test for the selected example", () => {
    const generated = createClientTestingSeed(clientDesign({
      applications: { client: { kind: "react-client", root: "client" } },
    }), [], { coverage: "none" }, {
      examples: [{ id: "inventory-reservation", owner: "inventory" }],
      sourceEntries: [sourceEntry("feature.example.inventory-reservation.reserve-stock", "inventory",
        "client/src/features/inventory/domain/examples/reserve-stock.ts")],
    });
    const testPath = "client/tests/src/features/inventory/domain/examples/_inventory-reservation.example.unit.test.ts";
    expect(generated.files[testPath]).toContain('@targets application:client');
    expect(generated.files[testPath]).toContain('reserveStock(24, 3)).toBe(21)');
    expect(generated.files[testPath]).toContain('reserveStock(24, 25)).toThrow("requested stock exceeds availability")');
    expect(generated.owners[testPath]).toBe("inventory");
  });

  it("mirrors the selected example test under its configured domain layer", () => {
    const generated = createClientTestingSeed(clientDesign({
      architecture: { layers: { domain: "business" } },
      applications: { client: { kind: "react-client", root: "client" } },
    }), [], { coverage: "none" }, {
      examples: [{ id: "inventory-reservation", owner: "inventory" }],
      sourceEntries: [sourceEntry("feature.example.inventory-reservation.reserve-stock", "inventory",
        "client/src/features/inventory/business/examples/reserve-stock.ts")],
    });
    const testPath = "client/tests/src/features/inventory/business/examples/_inventory-reservation.example.unit.test.ts";

    expect(generated.files[testPath]).toContain('@targets application:client');
    expect(generated.owners[testPath]).toBe("inventory");
    expect(generated.files).not.toHaveProperty("client/tests/src/features/inventory/domain/examples/_inventory-reservation.example.unit.test.ts");
  });

  it("generates a component test for the integrated inventory example", () => {
    const generated = createClientTestingSeed(clientDesign({
      architecture: { features: { inventory: { extensions: { "backend-integration": true } } } },
      applications: { client: { kind: "react-client", root: "client" } },
    }), [], { coverage: "none" }, {
      connectedInventory: true,
      examples: [{ id: "inventory-reservation", owner: "inventory" }],
      sourceEntries: [
        sourceEntry("feature.example.inventory-reservation.reserve-stock", "inventory",
          "client/src/features/inventory/domain/examples/reserve-stock.ts"),
        sourceEntry("feature.example.inventory-reservation.composition", "inventory",
          "client/src/features/inventory/composition/_create-stock-reservation.example.tsx"),
      ],
    });
    const testPath = "client/tests/src/features/inventory/composition/_stock-reservation.example.unit.test.tsx";
    expect(generated.files[testPath]).toContain('mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ sku: "SKU-001", available: 24 }) } as Response)');
    expect(generated.files[testPath]).toContain('method: "POST"');
    expect(generated.files[testPath]).toContain('JSON.stringify({ sku: "SKU-001", quantity: 4 })');
    expect(generated.owners[testPath]).toBe("inventory");
  });

  it("keeps the selected inventory example testable without API integration", () => {
    const generated = createClientTestingSeed(clientDesign({
      architecture: { features: { inventory: { extensions: { "backend-integration": false } } } },
      applications: { client: { kind: "react-client", root: "client" } },
    }), [], { coverage: "none" }, {
      examples: [{ id: "inventory-reservation", owner: "inventory" }],
      sourceEntries: [
        sourceEntry("feature.example.inventory-reservation.reserve-stock", "inventory",
          "client/src/features/inventory/domain/examples/reserve-stock.ts"),
        sourceEntry("feature.example.inventory-reservation.composition", "inventory",
          "client/src/features/inventory/composition/_create-stock-reservation.example.tsx"),
      ],
    });
    const testPath = "client/tests/src/features/inventory/composition/_stock-reservation.example.unit.test.tsx";
    expect(generated.files[testPath]).toContain('@scenario-id inventory-stock-client-memory');
    expect(generated.files[testPath]).toContain('1 units reserved. 23 remain.');
    expect(generated.files[testPath]).not.toContain('fetchMock');
  });

  const invalidTestPaths: [string, Parameters<typeof resolveClientTesting>[0]][] = [
    ["authored flat test path", { ...paths, tests: "client/src/tests" }],
    ["null flat test path", { ...paths, tests: null }],
  ];

  it.each(invalidTestPaths)("rejects invalid client test roots: %s", (_label, testPaths) => {
    expect(() => resolveClientTesting(testPaths)).toThrow(TypeError);
  });

  const invalidMutations: [string, (config: FixtureConfig) => void][] = [
    ["unsupported app runner", (config) => {
      const testing = config.applications.client.testing;
      if (!testing) throw new TypeError("Expected client testing configuration.");
      Object.assign(testing, { runner: "jest" });
    }],
    ["invalid coverage choice", (config) => {
      const testing = config.applications.client.testing;
      if (!testing) throw new TypeError("Expected client testing configuration.");
      Object.assign(testing, { coverage: 80 });
    }],
    ["package tests traversal", (config) => {
      const packages = config.tooling.testing.packages;
      if (!packages?.[0]) throw new TypeError("Expected package testing configuration.");
      packages[0].tests = "../outside";
    }],
    ["duplicate package test ownership", (config) => {
      const packages = config.tooling.testing.packages;
      if (!packages?.[0]) throw new TypeError("Expected package testing configuration.");
      packages.push(structuredClone(packages[0]));
    }],
  ];

  it.each(invalidMutations)("rejects conflicting or unsupported testing contracts: %s", (_label, mutate) => {
    const config = explicitFixtureConfig({ paths,
      applications: { client: { kind: "react-client", root: "client", testing: {} } },
      testing: { packages: [{ path: "packages/money" }] } });
    mutate(config);
    expect(() => resolveRepositoryConfig(config, process.cwd())).toThrow(/incomplete or invalid explicit configuration/);
  });
});
