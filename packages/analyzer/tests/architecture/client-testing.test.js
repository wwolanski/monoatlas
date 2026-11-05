import { describe, expect, it } from "vitest";
import { createSeedDesign, createSeedProject, resolveClientTesting, resolvePackageTesting } from "@repoatlas/analyzer/architecture";
import { createClientTestingSeed } from "@/infrastructure/generation/client-testing-seed.js";
import { resolveRepositoryConfig } from "@repoatlas/analyzer/config";
import { explicitFixtureConfig } from "../support/explicit-fixture-config.js";

const paths = { source: "client/src", features: "client/src/features", tests: "client/tests", packages: "packages" };
const resolve = (input) => resolveRepositoryConfig(explicitFixtureConfig(input), process.cwd());

describe("application and package testing contracts", () => {
  it("keeps tests with the application and preserves renamed source responsibilities", () => {
    const design = createSeedDesign();
    expect(design.paths.tests).toBe("client/tests");
    const plan = resolveClientTesting({ ...paths, features: "client/src/modules" });
    expect(plan).toMatchObject({ root: "client/tests", featureRoot: "client/tests/modules", e2eRoot: "client/tests/e2e", setupFile: "client/tests/setup.ts" });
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
      featureNames: ["billing"], architecture: { layers: { domain: "business", ui: "ui" }, extensions: { "ui-state": true } } }));
    const files = Object.fromEntries(project.entries.filter((entry) => entry.kind === "file").map((entry) => [entry.path, entry.content]));
    expect(files["web/tests/features/billing/business/greeting.test.ts"]).toContain("@/features/billing/business/greeting.js");
    expect(files["web/tests/features/billing/ui/components/greeting-form.test.tsx"]).toContain("FeatureUiStateScope");
    expect(files["web/vitest.config.js"]).toContain('"tests/e2e/**"');
    expect(files["web/playwright.config.js"]).toContain('"./tests/e2e"');
    expect(JSON.parse(files["web/package.json"]).scripts).toMatchObject({ test: "vitest run --config vitest.config.js", "test:e2e": "playwright test" });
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
    expect(config.tooling.testing.packages[0].environment).toBe("node");
  });

  it("does not emit coverage tooling when adoption selects none", () => {
    const generated = createClientTestingSeed({ paths }, [], { coverage: "none" });
    expect(generated.files["vitest.config.js"]).not.toContain('provider: "v8"');
    expect(generated.plan.dependencies).not.toHaveProperty("@vitest/coverage-v8");
    expect(generated.plan.commands).not.toHaveProperty("coverage");
  });

  it.each([
    ["authored flat test path", (config) => { config.paths = { tests: "client/src/tests" }; }],
    ["null flat test path", (config) => { config.paths = { tests: null }; }],
    ["unsupported app runner", (config) => { config.applications.client.testing.runner = "jest"; }],
    ["invalid coverage choice", (config) => { config.applications.client.testing.coverage = 80; }],
    ["package tests traversal", (config) => { config.tooling.testing.packages[0].tests = "../outside"; }],
    ["duplicate package test ownership", (config) => { config.tooling.testing.packages.push(structuredClone(config.tooling.testing.packages[0])); }],
  ])("rejects conflicting or unsupported testing contracts: %s", (_label, mutate) => {
    const config = explicitFixtureConfig({ paths,
      applications: { client: { kind: "react-client", root: "client", testing: {} } },
      testing: { packages: [{ path: "packages/money" }] } });
    mutate(config);
    expect(() => resolveRepositoryConfig(config, process.cwd())).toThrow();
  });
});
