/*
 * @scenario-id monoatlas-analyzer-workspace-configure-tests-plan
 * @targets package:analyzer
 * @scenario plans the contract and only creates missing test tooling, with E2E excluded
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: plans the contract and only creates missing test tooling, with E2E excluded
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { linkWorkspaceNodeModules } from "#tests/support/link-workspace-node-modules.js";
import { readMutableRepositoryConfig } from "#tests/support/read-mutable-repository-config.js";
import { applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { planRepositoryChange, seedWorkspace, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";


const roots: string[] = [];
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-tests-plan-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } } });
  fs.writeFileSync(path.join(root, "client/vite.config.js"), "export default {};\n");
  fs.rmSync(path.join(root, "client/tests"), { recursive: true, force: true });
  fs.rmSync(path.join(root, "vitest.config.js"), { force: true });
  fs.rmSync(path.join(root, "client/vitest.config.js"), { force: true });
  const configPath = path.join(root, ".monoatlas/config.yaml");
  const config = readMutableRepositoryConfig(fs.readFileSync(configPath, "utf8"));
  config.applications.client.testing = null;
  fs.writeFileSync(configPath, stringify(config));
  linkWorkspaceNodeModules(root);
  return root;
}

const selectedTesting = { runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "v8" };
const configureTests = { kind: "configure-tests", scope: { kind: "application", applicationId: "client" }, testing: selectedTesting };

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("configure-tests repository lifecycle plan", () => {
  it("plans the contract and only creates missing test tooling, with E2E excluded", () => {
    const root = fixture();
    const before = fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8");
    const plan = planRepositoryChange({ root, change: configureTests });
    expect(plan.status).toBe("requires-work");
    expect(plan.scope).toMatchObject({ kind: "application", application: "client", path: "client/tests", module: "tests" });
    expect(plan.clientTesting?.root).toBe("client/tests");
    expect(plan.targetContract).not.toHaveProperty("paths");
    expect(plan.targetContract.applications.client.workspaceId).toBe("client");
    expect(plan.targetContract.applications.client.testing).toEqual({ runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "v8" });
    expect(plan.operations.map(({ path: file }) => file)).toEqual(expect.arrayContaining([
      "client/tests", "client/tests/setup.ts", "client/vitest.config.js", ".monoatlas/config.yaml",
    ]));
    const vitest = plan.operations.find((entry) => entry.path === "client/vitest.config.js")?.contents;
    expect(vitest).toContain('"tests/e2e/**"');
    expect(vitest).toContain('environment: "jsdom"');
    expect(vitest).toContain('provider: "v8"');
    expect(plan.tasks.some((entry) => entry.code === "add-client-test-script")).toBe(true);
    expect(plan.tasks.some((entry) => entry.code === "review-client-test-types" && entry.path === "client/tsconfig.json")).toBe(true);
    expect(plan.tasks.some((entry) => entry.code === "review-client-test-knip" && entry.path === "knip.json")).toBe(true);
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(before);
  });

  it("rejects legacy testing fields and missing application identity", () => {
    const root = fixture();
    expect(() => planRepositoryChange({ root, change: { ...configureTests, testsPath: "client/specs" } }))
      .toThrow("Unknown configure-tests field: testsPath.");
    const missing = planRepositoryChange({ root, change: { ...configureTests, scope: { kind: "application", applicationId: "missing" } } });
    expect(missing.status).toBe("blocked");
    expect(missing.blockers).toContainEqual(expect.objectContaining({ code: "application-unknown" }));
    expect(() => planRepositoryChange({ root, change: { kind: "configure-tests", scope: { kind: "repository" }, testing: selectedTesting } }))
      .toThrow("repository requires applicationId.");
  });

  it("preserves existing application test choices when a request changes only part of them", () => {
    const root = fixture();
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = readMutableRepositoryConfig(fs.readFileSync(configPath, "utf8"));
    config.applications.client.testing = { runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "none" };
    fs.writeFileSync(configPath, stringify(config));

    const plan = planRepositoryChange({ root, change: { ...configureTests, testing: { ...selectedTesting, coverage: "none" } } });

    expect(plan.targetContract.applications.client.testing).toEqual(config.applications.client.testing);
    expect(plan.operations.find((entry) => entry.path === "client/vitest.config.js")?.contents).not.toContain('provider: "v8"');
  });

  it.each([
    { kind: "add-feature", feature: "cart", scope: { kind: "application", applicationId: "client" }, testing: { coverage: "none" } },
    { kind: "configure-state", feature: "orders", scope: { kind: "application", applicationId: "client" }, testing: { coverage: "none" } },
  ])("rejects test choices on non-testing requests: %j", (change) => {
    const root = fixture();
    expect(() => planRepositoryChange({ root, change })).toThrow(/testing/);
  });

  it("derives public comparison paths from the declared application when paths are omitted", () => {
    const root = fixture();
    const result = planRepositoryChange({ root, change: { kind: "add-feature", feature: "cart",
      scope: { kind: "application", applicationId: "client" } } });

    expect(result.boundaries).toContainEqual(expect.objectContaining({ path: "client/src/features/cart" }));
    expect(result.boundaries).not.toContainEqual(expect.objectContaining({ path: "src/features/cart" }));
  });

  it("keeps custom Vitest files and scripts, and reports setup work for review", () => {
    const root = fixture();
    const custom = "export default { test: { retry: 2 } };\n";
    fs.writeFileSync(path.join(root, "client/vitest.config.js"), custom);
    const packagePath = path.join(root, "client/package.json");
    fs.writeFileSync(packagePath, `${JSON.stringify({ name: "client", scripts: { "test:client": "vitest run --custom" } }, null, 2)}\n`);
    const plan = planRepositoryChange({ root, change: configureTests });
    expect(plan.operations.some((entry) => entry.path === "client/vitest.config.js")).toBe(false);
    expect(plan.tasks.some((entry) => entry.code === "merge-vitest-config")).toBe(true);
    expect(plan.tasks).toContainEqual(expect.objectContaining({ code: "add-client-test-script", script: "test:client",
      path: "client/package.json", application: "client", command: "vitest run --config vitest.config.js" }));
    expect(fs.readFileSync(path.join(root, "client/vitest.config.js"), "utf8")).toBe(custom);
    expect(fs.readFileSync(packagePath, "utf8")).toContain("--custom");
  });

  it("reports only existing client tests that do not mirror a source file", () => {
    const root = fixture();
    const mirrored = "client/tests/src/features/orders/domain/greeting.test.ts";
    const orphan = "client/tests/src/features/orders/legacy/legacy.test.ts";
    const colocated = "client/src/features/orders/domain/legacy.test.ts";
    const source = path.join(root, "client/src/features/orders/domain/greeting.ts");
    fs.mkdirSync(path.dirname(source), { recursive: true });
    fs.writeFileSync(source, "export const greeting = 'hello';\n");
    for (const file of [mirrored, orphan]) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), "import { test } from 'vitest';\ntest('sample', () => {});\n");
    }
    fs.writeFileSync(path.join(root, colocated), "test('legacy', () => {});\n");
    const plan = planRepositoryChange({ root, change: configureTests });
    const review = plan.tasks.find((entry) => entry.code === "review-existing-client-tests");
    expect(review?.tests).toEqual([
      { path: colocated, destination: "client/tests/src/features/orders/domain/legacy.test.ts" },
      { path: orphan },
    ]);
  });

  it("uses the declared application identity and derives its tests root from the application root", () => {
    const root = fixture();
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = readMutableRepositoryConfig(fs.readFileSync(configPath, "utf8"));
    config.workspaces.storefront = { root: "apps/storefront", manifest: "apps/storefront/package.json" };
    delete config.workspaces.client;
    config.applications.storefront = { ...config.applications.client, workspaceId: "storefront" };
    delete config.applications.client;
    const testingSystem = config.testingSystem;
    if (!testingSystem) throw new TypeError("Expected the fixture testing system.");
    const oldOwner = "application:client";
    const newOwner = "application:storefront";
    testingSystem.owners.forEach((owner: { owner: string }) => { if (owner.owner === oldOwner) owner.owner = newOwner; });
    testingSystem.suites.forEach((suite: { owner: string; cwd: string; files: { include: string[]; exclude: string[] }; participants: { owner: string | null }[] }) => {
      if (suite.owner === oldOwner) suite.owner = newOwner;
      suite.cwd = suite.cwd === "client" ? "apps/storefront" : suite.cwd.replace(/^client\//, "apps/storefront/");
      suite.files.include = suite.files.include.map((pattern: string) => pattern.replace(/^client\//, "apps/storefront/"));
      suite.files.exclude = suite.files.exclude.map((pattern: string) => pattern.replace(/^client\//, "apps/storefront/"));
      suite.participants.forEach((participant) => { if (participant.owner === oldOwner) participant.owner = newOwner; });
    });
    testingSystem.gates.forEach((gate: { scopeOwners: string[] }) => {
      gate.scopeOwners = gate.scopeOwners.map((owner) => owner === oldOwner ? newOwner : owner);
    });
    testingSystem.requirements.forEach((requirement: { owner: string }) => { if (requirement.owner === oldOwner) requirement.owner = newOwner; });
    fs.mkdirSync(path.join(root, "apps/storefront/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/storefront/package.json"), JSON.stringify({ name: "storefront" }));
    fs.writeFileSync(path.join(root, "apps/storefront/vite.config.js"), "export default {};\n");
    fs.rmSync(path.join(root, "client/vitest.config.js"), { force: true });
    fs.writeFileSync(configPath, stringify(config));
    const legacy = "apps/storefront/tests/features/orders/domain/greeting.test.ts";
    fs.mkdirSync(path.dirname(path.join(root, legacy)), { recursive: true });
    fs.writeFileSync(path.join(root, legacy), "test('sample', () => {});\n");
    const plan = planRepositoryChange({ root, change: { ...configureTests, scope: { kind: "application", applicationId: "storefront" } } });
    const review = plan.tasks.find((entry) => entry.code === "review-existing-client-tests");
    expect(plan.scope).toMatchObject({ kind: "application", application: "storefront", path: "apps/storefront/tests" });
    expect(plan.clientTesting?.root).toBe("apps/storefront/tests");
    expect(review?.tests).toContainEqual({ path: legacy,
      destination: "apps/storefront/tests/src/features/orders/domain/greeting.test.ts" });
    expect(plan.preconditions).toEqual(expect.arrayContaining([expect.objectContaining({ path: legacy, kind: "file" })]));
  });

  it("invalidates a reviewed plan when its application root changes", () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: configureTests });
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = readMutableRepositoryConfig(fs.readFileSync(configPath, "utf8"));
    config.workspaces.client.root = "apps/storefront";
    config.workspaces.client.manifest = "apps/storefront/package.json";
    fs.writeFileSync(configPath, stringify(config));
    fs.mkdirSync(path.join(root, "apps/storefront/src"), { recursive: true });

    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(false);
    expect(planRepositoryChange({ root, change: configureTests }).clientTesting?.root).toBe("apps/storefront/tests");
  });

  it("retains derived source, feature, and test paths only as resolved planner values", () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: configureTests });
    expect(plan.clientTesting?.root).toBe("client/tests");
    expect(plan.operations.map(({ path: file }) => file)).toContain("client/tests/setup.ts");
    expect(plan.tasks.some((entry) => entry.code === "review-existing-client-tests")).toBe(false);
    expect(plan.targetContract.workspaces.client.root).toBe("client");
  });

  it("renders the selected no-coverage setup without installing a coverage provider", () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: { ...configureTests, testing: { ...selectedTesting, coverage: "none" } } });
    const vitest = plan.operations.find((entry) => entry.path === "client/vitest.config.js")?.contents;
    expect(plan.targetContract.applications.client.testing).toHaveProperty("coverage", "none");
    expect(vitest).not.toContain('provider: "v8"');
  });

  it("supports dry-run and apply while rejecting a plan after its Vite inputs change", async () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: configureTests });
    const dryRun = await applyRepositoryChangePlan({ root, plan, dryRun: true });
    expect(dryRun.ok).toBe(true);
    expect(dryRun.status).toBe("dry-run");
    expect(fs.existsSync(path.join(root, "client/vitest.config.js"))).toBe(false);

    fs.appendFileSync(path.join(root, "client/vite.config.js"), "\n// changed after plan\n");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(false);

    const current = planRepositoryChange({ root, change: configureTests });
    const applied = await applyRepositoryChangePlan({ root, plan: current });
    expect(applied.ok).toBe(true);
    expect(applied.status).toBe("requires-work");
    expect(fs.existsSync(path.join(root, "client/tests/setup.ts"))).toBe(true);
    expect(fs.existsSync(path.join(root, "client/vitest.config.js"))).toBe(true);
    expect(readMutableRepositoryConfig(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).applications.client.testing).toMatchObject({ coverage: "v8" });
  });
});
