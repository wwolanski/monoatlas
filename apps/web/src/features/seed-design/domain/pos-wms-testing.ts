import { createGeneratedTestingSuite, proposeTestingSystem, resolveRepositoryModel } from "@repoatlas/analyzer/architecture";

import type { RepositoryModelConfig, TestingSystemDeclaration } from "@repoatlas/analyzer/architecture";

const commonCapabilities: TestingSystemDeclaration["gates"][number]["requiredCapabilities"] = [
  "inventory", "imports", "quality", "discovery", "results",
];

/** Declare the runners, owner scopes and required suite gate used by the POS/WMS sample. */
export function configurePosWmsTesting(config: RepositoryModelConfig): RepositoryModelConfig {
  const client = config.applications.client;
  const api = config.applications.api;
  if (!client || !api || !config.packages.contracts || !config.packages.core) {
    throw new TypeError("POS/WMS testing requires client, api, contracts and core owners.");
  }
  const applications: RepositoryModelConfig["applications"] = {
    ...config.applications,
    client: { ...client, testing: { runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "none" } as const },
    api: { ...api, testing: { runner: "node-test", environment: "node", files: ["tests/**/*.integration.test.ts"] } as const },
  };
  const owners: TestingSystemDeclaration["gates"][number]["scopeOwners"] = [
    "application:client", "application:api", "package:contracts", "package:core",
  ];
  const suites: TestingSystemDeclaration["suites"] = [
    createGeneratedTestingSuite({ id: "client-unit", owner: "application:client", kind: "unit", runner: "vitest", runnerVersion: "4.1.12",
      cwd: "apps/client", config: "vitest.config.js", files: ["tests/src/**/*.unit.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"],
      environment: "jsdom", coverage: false }),
    createGeneratedTestingSuite({ id: "client-browser", owner: "application:client", kind: "e2e", runner: "playwright", runnerVersion: "1.64.1",
      cwd: "apps/client", config: "playwright.config.js", files: ["tests/e2e/**/*.e2e.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"], environment: "browser" }),
    createGeneratedTestingSuite({ id: "api-integration", owner: "application:api", kind: "integration", runner: "node-test", runnerVersion: "24.22.1",
      cwd: "apps/api", files: ["tests/**/*.integration.test.ts"], environment: "node", coverage: false }),
    createGeneratedTestingSuite({ id: "contracts-unit", owner: "package:contracts", kind: "unit", runner: "node-test", runnerVersion: "24.22.1",
      cwd: "packages/contracts", files: ["tests/src/public-entry.unit.test.mjs"], environment: "node", coverage: false }),
    createGeneratedTestingSuite({ id: "core-unit", owner: "package:core", kind: "unit", runner: "node-test", runnerVersion: "24.22.1",
      cwd: "packages/core", files: ["tests/src/public-entry.unit.test.mjs"], environment: "node", coverage: false }),
  ];
  const gate: TestingSystemDeclaration["gates"][number] = {
    id: "pos-wms-primary",
    scopeOwners: owners,
    requiredSuites: suites.map(({ id }) => ({ suite: id, variants: ["default"] })),
    requiredCapabilities: commonCapabilities,
    policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false },
  };
  const next = { ...config, applications };
  const model = resolveRepositoryModel(next);
  return {
    ...next,
    testingSystem: proposeTestingSystem(model, {
      sourceRootsByOwner: {
        "application:client": ["src"],
        "application:api": ["src"],
        "package:contracts": ["src"],
        "package:core": ["src"],
      },
      suites,
      gates: [gate],
      requirements: [],
      quarantine: [],
      deviations: [],
    }),
  };
}
