import { describe, expect, it } from "vitest";

import { materializeRepositoryConfig } from "#src/features/architecture/domain/repository-configuration.js";
import { createVitestPolicy, proposeTestingSystemV2 } from "#src/features/architecture/index.js";
import { generatedTestingSystem, generatedTestSuite } from "#src/features/seed/domain/generation/testing-system-seed.js";

describe("generated testing system", () => {
  it.each([null, createVitestPolicy(2)])("retains an explicit v2 policy choice when generating suites (%j)", (choice) => {
    const config = materializeRepositoryConfig();
    const previous = generatedTestingSystem(config, []);
    expect(previous.apiVersion).toBe("monoatlas.testing-system/v1");
    expect(previous).not.toHaveProperty("vitestPolicy");
    const testingSystem = proposeTestingSystemV2(previous, choice);
    const suite = generatedTestSuite({ id: "unit", owner: "repository", kind: "unit", runner: "vitest",
      runnerVersion: "5.1.2", cwd: ".", files: ["tests/**/*.unit.test.ts"], environment: "node" });
    const updated = generatedTestingSystem({ ...config, testingSystem }, [suite], { repository: ["scripts"] });
    expect(updated).toMatchObject({ apiVersion: "monoatlas.testing-system/v2", vitestPolicy: choice, suites: [suite],
      gates: [{ requiredSuites: [{ suite: "unit", variants: ["default"] }] }] });
    expect(testingSystem.suites).toEqual([]);
  });
});
