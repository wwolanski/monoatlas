import type { TestingSystemModel } from "#src/features/architecture/index.js";

type Owner = TestingSystemModel["owners"][number];
type Suite = TestingSystemModel["suites"][number];

export function testingOwner(overrides: Partial<Owner> = {}): Owner {
  return {
    owner: "repository", management: "managed", ownerKind: "repository",
    root: ".", sourceRoots: ["src"], testRoot: "tests", units: [], unitPaths: {}, reason: null,
    ...overrides,
  };
}

export function testingSuite(overrides: Partial<Suite> & Pick<Suite, "id">): Suite {
  return {
    ownerRoot: ".", owner: "repository", kind: "unit", runner: "node-test", runnerVersion: "24.0.0",
    bridgeVersion: null, cwd: ".", config: null, command: null, retryPolicy: { retries: 1 }, requiredCapabilities: [],
    files: { include: [], exclude: [] }, timeoutMs: 120_000, environment: "node", participants: [], variants: [], prerequisites: [],
    coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
    ...overrides,
  };
}
