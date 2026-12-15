import { describe, expect, it } from "vitest";

import { materializeRepositoryConfig } from "#src/features/architecture/domain/repository-configuration.js";
import { createVitestPolicy, proposeTestingSystemV2 } from "#src/features/architecture/index.js";
import { generatedTestingSystem, generatedTestSuite } from "#src/features/seed/domain/generation/testing-system-seed.js";

describe("generated testing system", () => {
  it.each([null, createVitestPolicy(2)])("retains an explicit v2 policy choice when generating suites (%j)", (choice) => {
    const config = materializeRepositoryConfig();
    const previous = generatedTestingSystem(config, []);
    expect(previous.apiVersion).toBe("monoatlas.testing-system/v3");
    expect(previous).toHaveProperty("vitestPolicy", null);
    const testingSystem = proposeTestingSystemV2(previous, choice);
    const suite = generatedTestSuite({ id: "unit", owner: "repository", kind: "unit", runner: "vitest",
      runnerVersion: "5.1.2", cwd: ".", files: ["tests/**/*.unit.test.ts"], environment: "node" });
    const updated = generatedTestingSystem({ ...config, testingSystem }, [suite], { repository: ["scripts"] });
    expect(updated).toMatchObject({ apiVersion: "monoatlas.testing-system/v2", vitestPolicy: choice, suites: [suite],
      gates: [{ requiredSuites: [{ suite: "unit", variants: ["default"] }] }] });
    expect(testingSystem.suites).toEqual([]);
  });

  it("recommends active v3 execution controls for a fresh Vitest project", () => {
    const config = materializeRepositoryConfig();
    const suite = generatedTestSuite({ id: "unit", owner: "repository", kind: "unit", runner: "vitest",
      runnerVersion: "5.1.2", cwd: ".", files: ["tests/**/*.unit.test.ts"], environment: "node" });

    const testingSystem = generatedTestingSystem(config, [suite]);

    expect(testingSystem).toMatchObject({
      apiVersion: "monoatlas.testing-system/v3",
      vitestPolicy: { scope: "all-managed-vitest", nestedAnalysis: { matlasCheckMaxWorkers: 1 } },
      suites: [{ id: "unit", executionPolicy: {
        environmentProof: "project", maxWorkers: 1, maxConcurrency: null, budget: null,
      }, environmentVariables: {
        MONOATLAS_TEST_WORKERS: { classification: "public", required: false },
        MONOATLAS_CI_TEST_WORKERS: { classification: "public", required: false },
      } }],
      gates: [{ id: "generated-primary", requiredSuites: [{ suite: "unit", variants: ["default"] }] }],
    });
  });

  it("uses runner-compatible v3 recommendations and leaves external suites ungoverned", () => {
    const config = materializeRepositoryConfig();
    const suites = [
      generatedTestSuite({ id: "integration", owner: "repository", kind: "integration", runner: "node-test",
        runnerVersion: "24.0.0", cwd: ".", files: ["tests/**/*.integration.test.ts"], environment: "node" }),
      generatedTestSuite({ id: "browser", owner: "repository", kind: "e2e", runner: "playwright",
        runnerVersion: "1.64.1", cwd: ".", files: ["tests/**/*.e2e.test.ts"], environment: "browser" }),
      generatedTestSuite({ id: "external", owner: "repository", kind: "integration", runner: "external",
        runnerVersion: "1.0.0", cwd: ".", files: ["tests/external/**/*.test.ts"], environment: "node" }),
    ];

    const testingSystem = generatedTestingSystem(config, suites);

    expect(testingSystem).toMatchObject({ apiVersion: "monoatlas.testing-system/v3", vitestPolicy: null,
      suites: [
        { id: "integration", executionPolicy: { environmentProof: "none", maxWorkers: 1, maxConcurrency: null, budget: null } },
        { id: "browser", executionPolicy: { environmentProof: "none", maxWorkers: 1, maxConcurrency: null, budget: null } },
        { id: "external", executionPolicy: null },
      ] });
  });

  it("retains an explicitly selected v1 testing declaration", () => {
    const config = materializeRepositoryConfig();
    const initial = generatedTestingSystem(config, [generatedTestSuite({ id: "unit", owner: "repository", kind: "unit",
      runner: "vitest", runnerVersion: "5.1.2", cwd: ".", files: ["tests/**/*.unit.test.ts"], environment: "node" })]);
    const legacy = {
      apiVersion: "monoatlas.testing-system/v1" as const,
      convention: initial.convention,
      owners: initial.owners,
      suites: initial.suites.map((suite) => {
        const copy = { ...suite };
        delete (copy as { executionPolicy?: typeof suite.executionPolicy }).executionPolicy;
        return copy;
      }),
      gates: initial.gates,
      requirements: initial.requirements,
      quarantine: initial.quarantine,
      deviations: initial.deviations,
    };
    const configured = { ...config, testingSystem: legacy };

    const regenerated = generatedTestingSystem(configured, [generatedTestSuite({ id: "unit", owner: "repository", kind: "unit",
      runner: "vitest", runnerVersion: "5.1.2", cwd: ".", files: ["tests/**/*.unit.test.ts"], environment: "node" })]);

    expect(regenerated.apiVersion).toBe("monoatlas.testing-system/v1");
    expect(regenerated.suites[0]).not.toHaveProperty("executionPolicy");
  });

  it("keeps existing suite execution-policy choices across v3 regeneration", () => {
    const config = materializeRepositoryConfig();
    const initial = generatedTestingSystem(config, [generatedTestSuite({ id: "unit", owner: "repository", kind: "unit",
      runner: "vitest", runnerVersion: "5.1.2", cwd: ".", files: ["tests/**/*.unit.test.ts"], environment: "node",
      environmentVariables: { MONOATLAS_TEST_WORKERS: { classification: "private", required: true } } })]);
    const chosenPolicy = { environmentProof: "module" as const, maxWorkers: 3, maxConcurrency: 2, budget: {
      reserveCpu: 1, reserveMiB: 512, workerMiB: 384,
    } };
    const configured = { ...config, testingSystem: {
      ...initial,
      suites: initial.suites.map((suite) => ({ ...suite, executionPolicy: chosenPolicy })),
      gates: initial.gates.map((gate) => ({ ...gate, policy: { ...gate.policy, allowSkip: true } })),
    } };
    const regenerated = generatedTestingSystem(configured, [generatedTestSuite({ id: "unit", owner: "repository", kind: "unit",
      runner: "vitest", runnerVersion: "5.1.2", cwd: ".", files: ["tests/**/*.unit.test.ts"], environment: "node" })]);

    expect(regenerated.apiVersion).toBe("monoatlas.testing-system/v3");
    expect(regenerated.suites[0].executionPolicy).toEqual(chosenPolicy);
    expect(regenerated.suites[0].environmentVariables).toMatchObject({
      MONOATLAS_TEST_WORKERS: { classification: "private", required: true },
      MONOATLAS_CI_TEST_WORKERS: { classification: "public", required: false },
    });
    expect(regenerated.gates[0].policy.allowSkip).toBe(true);
  });
});
