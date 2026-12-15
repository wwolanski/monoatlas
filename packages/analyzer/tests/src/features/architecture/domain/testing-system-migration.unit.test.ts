import { describe, expect, it } from "vitest";

import { createVitestPolicy, proposeTestingSystemMigration } from "#src/features/architecture/index.js";
import type { TestingSystemDeclaration, TestingSuiteDeclaration } from "#src/features/architecture/index.js";

function suite(id: string, runner: TestingSuiteDeclaration["runner"]): TestingSuiteDeclaration {
  return {
    id, owner: "repository", kind: "unit", runner,
    runnerVersion: runner === "vitest" ? "5.1.2" : runner === "node-test" ? "24.22.1" : "node/24.22.1",
    bridgeVersion: runner === "external" ? "monoatlas.test-bridge/v1" : null,
    cwd: ".", config: null,
    command: runner === "external" ? { executable: "node", args: ["tests/run.mjs"] } : null,
    retryPolicy: { retries: 0 }, requiredCapabilities: ["inventory", "discovery", "results"],
    files: { include: ["tests/**/*.test.ts"], exclude: [] }, timeoutMs: 30_000, environment: "node",
    participants: [], variants: [{ id: "default", required: true, project: null, platform: "any", shards: ["all"] }],
    prerequisites: [], coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
  };
}

function declaration(version: "monoatlas.testing-system/v1" | "monoatlas.testing-system/v2" = "monoatlas.testing-system/v1",
  suites: TestingSuiteDeclaration[] = [suite("vitest-main", "vitest")], profile?: ReturnType<typeof createVitestPolicy> | null): TestingSystemDeclaration {
  return {
    apiVersion: version, convention: "owner-mirror/v1",
    ...(version === "monoatlas.testing-system/v2" ? { vitestPolicy: profile ?? null } : {}),
    owners: [{ owner: "repository", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null }],
    suites, gates: [], requirements: [], quarantine: [], deviations: [],
  };
}

describe("testing-system v3 migration proposal", () => {
  it("preserves v1 author declarations and adds explicit null policy fields", () => {
    const source = declaration();
    const proposal = proposeTestingSystemMigration(source);

    expect(proposal.target.apiVersion).toBe("monoatlas.testing-system/v3");
    expect(proposal.target.vitestPolicy).toBeNull();
    expect(Object.hasOwn(proposal.target, "vitestPolicy")).toBe(true);
    expect(proposal.target.suites[0].executionPolicy).toBeNull();
    expect(proposal.target.owners).toEqual(source.owners);
    expect(proposal.target.suites[0]).toMatchObject({ id: source.suites[0].id, files: source.suites[0].files, variants: source.suites[0].variants });
    expect(proposal.activation).toEqual({ vitestSuites: [], executionPolicySuites: [], newlyActivatedRuleIds: [] });
    expect(proposal.changes.map(({ path }) => path)).toEqual([
      "testingSystem.apiVersion", "testingSystem.vitestPolicy", "testingSystem.suites.vitest-main.executionPolicy",
    ]);
    expect(source.apiVersion).toBe("monoatlas.testing-system/v1");
    expect(Object.hasOwn(source, "vitestPolicy")).toBe(false);
  });

  it("retains an active v2 profile and reports newly active v3 requirements", () => {
    const profile = createVitestPolicy(4);
    const source = declaration("monoatlas.testing-system/v2", [suite("vitest-main", "vitest")], profile);
    const proposal = proposeTestingSystemMigration(source, "preserve");

    expect(proposal.target.vitestPolicy).toEqual(profile);
    expect(proposal.target.suites[0].executionPolicy).toBeNull();
    expect(proposal.activation.vitestSuites).toEqual(["vitest-main"]);
    expect(proposal.activation.newlyActivatedRuleIds).toEqual(["TEST-050", "TEST-051", "TEST-052", "VITEST-040"]);
  });

  it("requires a separate recommendation choice to activate runner and execution policies", () => {
    const source = declaration("monoatlas.testing-system/v2", [
      suite("vitest-main", "vitest"), suite("external-suite", "external"),
    ], null);
    const proposal = proposeTestingSystemMigration(source, "recommended");

    expect(proposal.target.vitestPolicy).toEqual(createVitestPolicy(1));
    expect(proposal.target.suites.map(({ executionPolicy }) => executionPolicy)).toEqual([
      { environmentProof: "project", maxWorkers: 1, maxConcurrency: null, budget: null }, null,
    ]);
    expect(proposal.target.suites[0].environmentVariables).toEqual({
      MONOATLAS_TEST_WORKERS: { classification: "public", required: false },
      MONOATLAS_CI_TEST_WORKERS: { classification: "public", required: false },
    });
    expect(proposal.target.suites[1].environmentVariables).toBeUndefined();
    expect(proposal.activation.vitestSuites).toEqual(["vitest-main"]);
    expect(proposal.activation.executionPolicySuites).toEqual(["vitest-main"]);
    expect(proposal.activation.newlyActivatedRuleIds).toEqual([
      "TEST-050", "TEST-051", "TEST-052", "TEST-053", "TEST-054", "VITEST-040",
    ]);
    expect(proposal.changes.find(({ path }) => path === "testingSystem.vitestPolicy")?.after).toEqual(createVitestPolicy(1));
  });

  it("recommends bounded policies for native runners without activating Vitest", () => {
    const source = declaration("monoatlas.testing-system/v2", [suite("node-suite", "node-test")], null);
    const proposal = proposeTestingSystemMigration(source, "recommended");

    expect(proposal.target.vitestPolicy).toBeNull();
    expect(proposal.target.suites[0].executionPolicy).toEqual({
      environmentProof: "none", maxWorkers: 1, maxConcurrency: null, budget: null,
    });
    expect(proposal.activation.vitestSuites).toEqual([]);
    expect(proposal.activation.newlyActivatedRuleIds).toEqual(["TEST-054"]);
  });

  it("is idempotent on v3 declarations and rejects unsupported versions", () => {
    const migrated = proposeTestingSystemMigration(declaration(), "recommended").target;
    expect(proposeTestingSystemMigration(migrated).status).toBe("current");
    expect(proposeTestingSystemMigration(migrated).changes).toEqual([]);
    const unsupported = structuredClone(migrated);
    Object.defineProperty(unsupported, "apiVersion", { value: "monoatlas.testing-system/v4", enumerable: true });
    expect(() => proposeTestingSystemMigration(unsupported))
      .toThrow(/unsupported|version/i);
  });
});
