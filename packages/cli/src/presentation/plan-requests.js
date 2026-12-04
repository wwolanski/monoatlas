import { testingExamples } from "#cli/commands/testing-examples.js";

const client = { kind: "application", applicationId: "client" };
const orders = { scope: client, feature: "orders" };
const money = {
  packageId: "money", workspaceId: "money", name: "@example/money", root: "packages/money",
  blueprint: "pure", distribution: "publishable", examples: false, consumers: ["client"],
};
const moneySource = "client/src/money.ts";

export const planRequestTopics = {
  "add-feature": {
    summary: "Add a feature to a declared React application.",
    examples: [{ feature: "billing", scope: client }],
    notes: ["Select the application explicitly, even when the repository has one application.",
      "The new feature inherits application choices. Use decisions, extensions or presets for feature-local choices."],
  },
  "add-server": {
    summary: "Add a Node server application using a complete server design.",
    examples: [{ name: "@example/api", design: {
      apiVersion: "repoatlas.server-seed-design/v1", applicationId: "api", root: "apps/api",
      units: ["orders"], starters: true, example: false, registration: "explicit", http: true, schedule: false, workers: false,
    } }],
    notes: ["Use an unused application ID, package name and workspace root."],
  },
  "add-module": {
    summary: "Add a module to a declared Node server application.",
    examples: [{ application: "api", unit: "billing", starters: true }],
  },
  "add-package": {
    summary: "Add an internal workspace package from a blueprint.",
    examples: [money],
    notes: ["List the workspace IDs that consume the new package. Use an empty consumers array when there are none.",
      "Choose pure, contracts, browser, node or tooling for blueprint and publishable or source for distribution."],
  },
  "add-subpath": {
    summary: "Declare a public export subpath for an existing package.",
    examples: [{ packageId: "contracts", subpath: "./http",
      entry: { source: "src/http.ts", capabilities: ["browser", "node"], kind: "runtime" } }],
    notes: ["The entry source is relative to the package root."],
  },
  "configure-package": {
    summary: "Change a package's declared capabilities, public contract or policy.",
    examples: [{ packageId: "contracts", capabilities: ["browser", "node", "tooling"] }],
  },
  "configure-server": {
    summary: "Replace a declared Node server's architecture contract.",
    examples: async () => {
      const { createServerArchitecture, createServerHttp, createServerSchedule } = await import("@repoatlas/analyzer/architecture");
      const architecture = createServerArchitecture({ units: ["orders"] });
      return [{ application: "api", architecture: { ...architecture,
        fastify: createServerHttp(architecture), schedule: createServerSchedule(architecture) } }];
    },
    notes: ["Supply a complete server architecture and match the units already declared for that application.",
      "Keep each existing mechanism you intend to use. Omitting fastify, schedule or workers disables that mechanism for analysis.",
      "Review the plan's source wiring tasks before applying."],
  },
  "configure-fastify-routes": {
    summary: "Adopt selected Fastify route observations into a declared application contract.",
    examples: [{ kind: "configure-fastify-routes", scope: { kind: "application", applicationId: "api" },
      routes: [{ method: "GET", url: "/items/:itemId" }], expectedFingerprint: `sha256:${"a".repeat(64)}` }],
    notes: ["Run repoatlas routes <applicationId> and copy its fingerprint into expectedFingerprint.",
      "Select only complete proposals. Add allowWeakening: true only for a route explicitly reviewed as removing an existing requirement.",
      "OpenAPI-owned routes must be changed through their owning specification."],
  },
  "rename-owner": {
    summary: "Rename a package, application or business unit.",
    examples: [{ owner: { kind: "unit", application: "client", id: "orders" }, id: "fulfillment" }],
    notes: ["A renamed unit's root follows its new ID. Package owners can also change their npm name."],
  },
  "extract-package": {
    summary: "Move selected owner files to a new workspace package.",
    examples: [{ source: { kind: "application", id: "client" }, package: money,
      files: [{ from: moneySource, to: "src/money.ts" }], entry: moneySource }],
    notes: ["Set files[].from and entry relative to the repository root. Set files[].to relative to the new package."],
  },
  "organize-api": {
    summary: "Reorganize the API boundary of an existing React feature.",
    examples: [{ ...orders, decisions: { "api-operations": "read-write" },
      moves: [{
        from: "client/src/features/orders/infrastructure/api/load.ts",
        to: "client/src/features/orders/infrastructure/api/read/load.ts",
      }] }],
    notes: ["Enable backend-integration for the feature. Use real, repository-relative paths and split files with mixed responsibilities before assigning their destinations."],
  },
  "configure-library": {
    summary: "Select a library integration for an existing React feature.",
    examples: [{ ...orders, extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "server-cache-library": "tanstack-query" } }],
    notes: ["Choose one library decision. Include any prerequisite extensions the feature needs."],
  },
  "configure-state": {
    summary: "Change the state architecture for a React feature or application.",
    examples: [
      { ...orders, extensions: { "ui-state": true },
        decisions: { "ui-state-engine": "react", "ui-state-selectors": "directory", "ui-hooks": "directory" } },
      { scope: client, extensions: { "global-state": true }, decisions: { "global-state-engine": "react" } },
    ],
    notes: ["Omit feature for application-wide global state. Review consumer and lifecycle tasks before writing implementation changes."],
  },
  "configure-architecture": {
    summary: "Change a React feature's ports or an application's global style organization.",
    examples: [
      { ...orders, extensions: { "ports-and-adapters": true } },
      { scope: client, extensions: { "global-styles": true }, decisions: { "global-style-organization": "split" } },
    ],
    notes: ["Specify one transition per request. Ports changes target a feature. Global styles target the application."],
  },
  "configure-ports-and-adapters": {
    summary: "Change the ports and adapters boundary for a React feature.",
    examples: [{ ...orders, extensions: { "ports-and-adapters": true } }],
    notes: ["Set ports-and-adapters to false to plan a transition away from explicit ports. Review adapter and import tasks."],
  },
  "configure-tests": {
    summary: "Declare testing choices for an application.",
    examples: [{ scope: client, testing: { runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "v8" } }],
    notes: ["Use a complete Vitest or node-test declaration. Review tooling, dependencies and migration tasks before running tests."],
  },
  "configure-testing-system": {
    summary: "Plan a testing system and classify existing test files.",
    examples: [{ testingSystem: testingExamples["javascript-typescript"].testingSystem,
      classifications: [{ id: "release-unit", path: "tests/scripts/release.unit.test.mjs", level: "unit",
        targets: [{ owner: "repository" }] }] }],
    notes: ["This example has only the repository owner. Declare application, package and technical owners when they exist.",
      "Replace the path, targets and owner roots with the repository's test inventory and owners.",
      "See repoatlas tests example --profile javascript-typescript for a complete configuration."],
  },
};
