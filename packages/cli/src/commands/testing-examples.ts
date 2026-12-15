import { createVitestPolicy, proposeTestingSystemV2, testingSystemCatalog, type TestingCoverage, type TestingSystemDeclaration } from "@monoatlas/analyzer/architecture";

const emptyCoverage: TestingCoverage = { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] };
const ownerTesting: TestingSystemDeclaration = {
  apiVersion: "monoatlas.testing-system/v1",
  convention: "owner-mirror/v1",
  owners: [{ owner: "repository", sourceRoots: ["scripts"], testRoot: "tests", management: "managed", reason: null }],
  suites: [{
    id: "repository-unit", owner: "repository", kind: "unit", runner: "node-test", runnerVersion: "24.22.1",
    cwd: ".", config: null, bridgeVersion: null, command: null,
    retryPolicy: { retries: 0 }, requiredCapabilities: ["discovery", "results"],
    files: { include: ["tests/**/*.unit.test.{js,ts,mjs,mts,cjs,cts}"], exclude: [] }, timeoutMs: 120000, environment: "node",
    participants: [], variants: [{ id: "default", required: true, project: null, platform: "any", shards: [] }],
    prerequisites: [], coverage: emptyCoverage,
  }],
  gates: [], requirements: [], quarantine: [], deviations: [],
};

const vitestTesting = proposeTestingSystemV2({
  ...ownerTesting,
  suites: ownerTesting.suites.map((suite) => ({
    ...suite, runner: "vitest", runnerVersion: testingSystemCatalog.runnerVersions.vitest[0],
    config: "vitest.config.ts", files: { include: ["tests/**/*.unit.test.{js,ts,mjs,mts}"], exclude: ["**/fixtures/**"] },
  })),
  gates: [{ id: "ci", requiredSuites: [{ suite: "repository-unit", variants: ["default"] }],
    scopeOwners: ["repository"], requiredCapabilities: ["discovery", "results"],
    policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }],
}, createVitestPolicy(1));

const bridgeTesting: TestingSystemDeclaration = {
  apiVersion: "monoatlas.testing-system/v1",
  convention: "owner-mirror/v1",
  owners: [{ owner: "technical:python", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null }],
  suites: [{
    id: "python-unit", owner: "technical:python", kind: "unit", runner: "external", runnerVersion: "python/3.13.0",
    cwd: "tools/python", config: null, bridgeVersion: "monoatlas.test-bridge/v1",
    command: { executable: "python3", args: ["bridge.py"] }, retryPolicy: { retries: 0 },
    requiredCapabilities: ["discovery", "results"], files: { include: ["tools/python/tests/**/test_*.py"], exclude: [] },
    timeoutMs: 120000, environment: "node", participants: [],
    variants: [{ id: "default", required: true, project: null, platform: "any", shards: [] }],
    prerequisites: [], coverage: emptyCoverage,
  }],
  gates: [], requirements: [], quarantine: [], deviations: [],
};

const toolingTesting = (root: string) => ({
  packages: null,
  roots: [{ path: root, ownership: "external" }],
  filePatterns: ["**/{test,tests}/**/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"],
  externalPatterns: ["**/{integration,e2e,contract,acceptance}/**/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"],
  supportPatterns: ["**/{fixtures,mocks,__mocks__,testing}/**/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"],
});

/** Complete consumer configurations for testingSystem and tooling.testing. */
export const testingExamples = Object.freeze({
  "javascript-typescript": {
    description: "Repository-owned JavaScript or TypeScript tests using the native Node test runner.",
    toolingTesting: toolingTesting("tests"),
    testingSystem: ownerTesting,
  },
  "vitest-policy": {
    description: "Repository-owned Vitest suite with explicit v2 isolation, parallelism and nested analysis policy.",
    toolingTesting: toolingTesting("tests"),
    testingSystem: vitestTesting,
  },
  "execution-policy": {
    description: "Vitest v3 project proof and a single worker. Measure the worker tree before setting a memory budget.",
    toolingTesting: toolingTesting("tests"),
    testingSystem: {
      ...vitestTesting, apiVersion: "monoatlas.testing-system/v3", vitestPolicy: vitestTesting.vitestPolicy ?? null,
      suites: vitestTesting.suites.map((suite) => ({ ...suite,
        environmentVariables: { MONOATLAS_TEST_WORKERS: { classification: "public" as const, required: false },
          MONOATLAS_CI_TEST_WORKERS: { classification: "public" as const, required: false } },
        executionPolicy: { environmentProof: "project" as const, maxWorkers: 1, maxConcurrency: 2, budget: null } })),
    } satisfies TestingSystemDeclaration,
  },
  "technical-bridge": {
    description: "Standalone Python owner with a declared workspace and monoatlas.test-bridge/v1 adapter.",
    workspaces: { "python-tools": { root: "tools/python", manifest: null } },
    technical: { python: { workspaceId: "python-tools", language: "python", reason: "Standalone Python test owner." } },
    toolingTesting: toolingTesting("tools/python/tests"),
    testingSystem: bridgeTesting,
  },
});

/** Build the full canonical config consumers can validate or adapt after init. */
export async function createTestingExampleConfiguration(example: (typeof testingExamples)[keyof typeof testingExamples]): Promise<Record<string, unknown>> {
  const { materializeRepositoryConfig } = await import("@monoatlas/analyzer/architecture");
  const config = materializeRepositoryConfig({
    ...("workspaces" in example ? { workspaces: example.workspaces } : {}),
    ...("technical" in example ? { technical: example.technical } : {}),
    testingSystem: example.testingSystem,
  });
  if (!config.tooling || typeof config.tooling !== "object") throw new Error("Missing tooling configuration");
  Object.assign(config.tooling, { testing: structuredClone(example.toolingTesting) });
  return config;
}
