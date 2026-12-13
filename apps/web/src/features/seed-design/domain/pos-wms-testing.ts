import { createGeneratedTestingSuite, proposeTestingSystem, resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import type { RepositoryModelConfig, TestingSystemDeclaration } from "@monoatlas/analyzer/architecture";

const commonCapabilities: TestingSystemDeclaration["gates"][number]["requiredCapabilities"] = [
  "inventory", "imports", "quality", "discovery", "results",
];

/** Declare the runners, owner scopes and required suite gate used by the POS/WMS sample. */
export function configurePosWmsTesting(config: RepositoryModelConfig): RepositoryModelConfig {
  const client = config.applications.client;
  const api = config.applications.api;
  if (!client || !api || !config.packages.contracts || !config.packages.core || !config.packages.warehouse) {
    throw new TypeError("POS/WMS testing requires client, api, contracts, core and warehouse owners.");
  }
  const applications: RepositoryModelConfig["applications"] = {
    ...config.applications,
    client: { ...client, testing: { runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "none" } as const },
    api: { ...api, testing: { runner: "node-test", environment: "node", files: ["tests/**/*.integration.test.ts"] } as const },
  };
  const packages = ["contracts", "core", "warehouse"] as const;
  const owners: TestingSystemDeclaration["gates"][number]["scopeOwners"] = [
    "application:client", "application:api", ...packages.map(id => `package:${id}` as const),
  ];
  const suites: TestingSystemDeclaration["suites"] = [
    createGeneratedTestingSuite({ id: "client-unit", owner: "application:client", kind: "unit", runner: "vitest", runnerVersion: "4.1.12",
      cwd: "apps/client", config: "vitest.config.js", files: ["tests/src/**/*.unit.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"],
      environment: "jsdom", coverage: false }),
    createGeneratedTestingSuite({ id: "client-browser", owner: "application:client", kind: "e2e", runner: "playwright", runnerVersion: "1.64.1",
      cwd: "apps/client", config: "playwright.config.js", files: ["tests/e2e/**/*.e2e.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"], environment: "browser" }),
    createGeneratedTestingSuite({ id: "api-integration", owner: "application:api", kind: "integration", runner: "node-test", runnerVersion: "24.22.1",
      cwd: "apps/api", files: ["tests/**/*.integration.test.ts"], environment: "node", coverage: false }),
    ...packages.map(id => createGeneratedTestingSuite({
      id: `${id}-unit`, owner: `package:${id}`, kind: "unit", runner: "node-test", runnerVersion: "24.22.1",
      cwd: config.workspaces[config.packages[id].workspaceId].root, files: ["tests/src/public-entry.unit.test.mjs"],
      environment: "node", coverage: false,
    })),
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
        ...Object.fromEntries(packages.map(id => [`package:${id}`, ["src"]])),
      },
      suites,
      gates: [gate],
      requirements: [],
      quarantine: [],
      deviations: [],
    }),
  };
}
