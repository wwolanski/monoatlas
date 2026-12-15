import { testingExamples } from "#cli/commands/testing-examples.js";

const client = { kind: "application", applicationId: "client" };
const orders = { scope: client, feature: "orders" };
const money = {
  packageId: "money", workspaceId: "money", name: "@example/money", root: "packages/money",
  blueprint: "pure", distribution: "publishable", examples: false, consumers: ["client"],
};
const moneySource = "client/src/money.ts";

export const planRequestTopics: Record<string, {
  summary: string;
  examples: Record<string, unknown>[] | (() => Promise<Record<string, unknown>[]>);
  notes?: string[];
}> = {
  "add-feature": {
    summary: "Add a feature to a declared React application.",
    examples: [{ feature: "billing", scope: client }],
    notes: ["Select the application explicitly, even when the repository has one application.",
      "The new feature inherits application choices. Use decisions, extensions or presets for feature-local choices."],
  },
  "add-server": {
    summary: "Add a Node server application using a complete server design.",
    examples: async () => {
      const { createServerSeedDesign } = await import("@monoatlas/analyzer/architecture");
      return [{ name: "@example/api", design: createServerSeedDesign({
        applicationId: "api", root: "apps/api", units: ["orders"], starters: true,
        example: false, http: true, schedule: false, workers: false,
      }) }];
    },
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
      "Choose pure, contracts, browser, node or tooling for blueprint and publishable or source for distribution.",
      "For ports and adapters supply an enabled package policy with layout layered, portsAndAdapters true and portsAndAdaptersLayout flat or directional.",
      "For feature-layered packages use policy.features for each named feature. Set publicEntries to extra feature-relative public paths; the feature index is included automatically. Set portsAndAdapters and portsAndAdaptersLayout per feature when needed. The generator suggests src/features/{feature}/<layer>."],
  },
  "add-subpath": {
    summary: "Declare a public export subpath for an existing package.",
    examples: [{ packageId: "contracts", subpath: "./http",
      entry: { source: "src/http.ts", capabilities: ["browser", "node"], kind: "runtime" } }],
    notes: ["The entry source is relative to the package root."],
  },
  "configure-package": {
    summary: "Change a package's declared capabilities, public contract or policy.",
    examples: async () => {
      const { repositoryConfigurationCatalog } = await import("@monoatlas/analyzer/architecture");
      const { defaults } = repositoryConfigurationCatalog;
      if (!defaults || typeof defaults !== "object" || !("packagePolicy" in defaults) ||
          !defaults.packagePolicy || typeof defaults.packagePolicy !== "object" || !("defaultLayout" in defaults.packagePolicy)) {
        throw new Error("Missing package policy defaults");
      }
      const base = { packageId: "contracts", capabilities: ["browser", "node", "tooling"] };
      return [
        { ...base, architecture: {
          extensions: { "package-policy": true, "public-imports": true, "source-lint": true },
          decisions: { layout: defaults.packagePolicy.defaultLayout, layers: repositoryConfigurationCatalog.packageLayers,
            "source-entrypoints": [], "allowed-dependencies": null, facade: null, portable: null, contract: null },
        } },
        { ...base, architecture: {
          extensions: { "package-policy": true, "public-imports": true, "source-lint": true },
          decisions: { layout: "feature-layered", layers: {
            domain: "src/features/{feature}/domain", application: "src/features/{feature}/application",
            infrastructure: "src/features/{feature}/infrastructure", ui: "src/features/{feature}/ui",
            composition: "src/features/{feature}/composition",
          }, "source-entrypoints": [], "allowed-dependencies": null, facade: null, portable: null, contract: null },
          features: { orders: { extensions: { "ports-and-adapters": false },
            decisions: { "ports-and-adapters-layout": null, portable: null, "public-entries": ["api.ts"] } } },
        } },
      ];
    },
    notes: ["Choose layout feature-layered to organize package code under src/features/{feature}/<layer>.",
      "Declare each feature under architecture.features. Use public-entries for additional feature-relative public files; index.ts is included automatically."],
  },
  "configure-server": {
    summary: "Replace a declared Node server's architecture contract.",
    examples: async () => {
      const { authorOwnerArchitecture, createServerArchitecture, createServerHttp, createServerSchedule } = await import("@monoatlas/analyzer/architecture");
      const architecture = createServerArchitecture({ units: ["orders"] });
      const complete = { ...architecture, fastify: createServerHttp(architecture), schedule: createServerSchedule(architecture) };
      return [{ application: "api", architecture: authorOwnerArchitecture("node-server", complete) }];
    },
    notes: ["Supply the canonical node-server owner architecture and match the units already declared for that application.",
      "HTTP declarations use extensions.http and canonical decision IDs such as rate-limit; see matlas decisions --schema --profile node-server.",
      "Keep each existing mechanism you intend to use. Omit an extension only to disable that mechanism for analysis.",
      "Review the plan's source wiring tasks before applying."],
  },
  "configure-fastify-routes": {
    summary: "Adopt selected Fastify route observations into a declared application contract.",
    examples: [{ kind: "configure-fastify-routes", scope: { kind: "application", applicationId: "api" },
      routes: [{ method: "GET", url: "/items/:itemId" }], expectedFingerprint: `sha256:${"a".repeat(64)}` }],
    notes: ["Run matlas routes <applicationId> and copy its fingerprint into expectedFingerprint.",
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
    summary: "Change ports and adapters for a React feature or a layered package.",
    examples: [
      { ...orders, extensions: { "ports-and-adapters": true } },
      { ...orders, decisions: { "ports-and-adapters-layout": "directional" } },
      { ...orders, extensions: { "ports-and-adapters": true }, decisions: { "ports-and-adapters-layout": "directional" } },
      { scope: { kind: "package", packageId: "commerce", feature: "orders" }, extensions: { "ports-and-adapters": true },
        decisions: { "ports-and-adapters-layout": "directional" } },
      { scope: { kind: "package", packageId: "money" }, extensions: { "ports-and-adapters": true },
        decisions: { "ports-and-adapters-layout": "directional" } },
    ],
    notes: ["The layout choice changes both application/ports and infrastructure/adapters together.",
      "For packages, enable package policy and use the layered layout. Supply both fields, with a null layout when disabling the extension.",
      "Set ports-and-adapters to false to plan a transition away from explicit ports. Review the manual source-location and import tasks."],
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
        targets: [{ owner: "repository" }] }] },
      { testingSystem: testingExamples["vitest-policy"].testingSystem, classifications: [] }],
    notes: ["This example has only the repository owner. Declare application, package and technical owners when they exist.",
      "Replace the path, targets and owner roots with the repository's test inventory and owners.",
      "For v2, preserve your current owners, suites, gates and requirements. Choose an explicit vitestPolicy or null and review the plan before applying.",
      "See matlas tests example --profile vitest-policy for the isolated Vitest profile.",
      "See matlas tests example --profile javascript-typescript for a complete configuration."],
  },
};
