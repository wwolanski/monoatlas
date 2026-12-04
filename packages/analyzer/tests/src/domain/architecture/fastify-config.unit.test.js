import { describe, expect, it } from "vitest";

import {
  createServerArchitecture,
  getRepositoryModelReference,
  inspectRepositoryModelPath,
  resolveRepositoryModel,
  validateRepositoryModelConfig,
} from "@repoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const fastify = (overrides = {}) => ({
  version: 1,
  registration: "explicit",
  entry: { file: "src/app/assembly/index.ts", export: "buildApp" },
  modules: { orders: "src/modules/orders/index.ts" },
  autoloadEntries: [],
  routes: [{
    kind: "business",
    file: "src/modules/orders/presentation/routes.ts",
    method: "POST",
    url: "/orders/:id",
    body: true,
    query: true,
    success: [{ status: 200, contentType: "application/json" }],
    errors: [{ status: 400, contentType: "application/json" }],
  }],
  ...overrides,
});

function configWithServer({ units = ["orders"], architecture, testing = null } = {}) {
  const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units }] });
  if (architecture !== undefined) config.applications.api.architecture = architecture;
  if (testing !== null) config.applications.api.testing = testing;
  return config;
}

const valid = (config) => expect(validateRepositoryModelConfig(config)).toEqual([]);
const invalidAt = (config, fieldPart) => {
  const issues = validateRepositoryModelConfig(config);
  expect(issues.length).toBeGreaterThan(0);
  expect(issues.some(({ field }) => field.includes(fieldPart)), JSON.stringify(issues)).toBe(true);
  expect(() => resolveRepositoryModel(config)).toThrow();
};

describe("Fastify architecture configuration", () => {
  it("accepts one configurable module-root public entry and explicit application exports", () => {
    const architecture = {
      ...createServerArchitecture({
        units: ["orders"],
        modules: { orders: { portsAndAdapters: true, applicationExports: ["readOrder"] } },
        entries: { public: "module-api.ts" },
      }),
      fastify: fastify({ modules: { orders: "src/modules/orders/module-api.ts" } }),
    };
    valid(configWithServer({ architecture }));

    const missingExports = structuredClone(architecture);
    delete missingExports.modules.orders.applicationExports;
    invalidAt(configWithServer({ architecture: missingExports }), "applicationExports");

    for (const applicationExports of [["default"], ["readOrder", "readOrder"], ["not an identifier"]]) {
      const invalid = structuredClone(architecture);
      invalid.modules.orders.applicationExports = applicationExports;
      invalidAt(configWithServer({ architecture: invalid }), "applicationExports");
    }
  });

  it("accepts complete explicit route and module contracts and preserves them in inspection", () => {
    const routes = [
      ...fastify().routes,
      { ...fastify().routes[0], file: "src/modules/orders/presentation/other-routes.ts", method: "PUT", url: "/orders/:id/status" },
    ];
    const architecture = { ...createServerArchitecture({ units: ["orders"] }), fastify: fastify({ routes }) };
    const config = configWithServer({ architecture, testing: {
      runner: "node-test", environment: "node", files: ["tests/**/*.test.ts"],
    } });
    valid(config);

    const app = getRepositoryModelReference(config).applications[0];
    const inspection = inspectRepositoryModelPath(config,
      "services/api/src/modules/orders/presentation/routes.ts");
    expect(app.architecture.fastify).toEqual(architecture.fastify);
    expect(app.testing).toEqual(config.applications.api.testing);
    expect(inspection.ruleApplications.map(({ ruleId }) => ruleId)).toEqual(
      expect.arrayContaining(["HTTP-001", "HTTP-002", "HTTP-003", "HTTP-004", "HTTP-005", "HTTP-006"]));
    const bodyApplication = app.ruleApplications.find(({ ruleId, repositoryScope }) =>
      ruleId === "HTTP-002" && repositoryScope.unitId === "orders");
    expect(bodyApplication.parameters.routes).toEqual(expect.arrayContaining(routes));
    expect(bodyApplication.parameters.routes).toHaveLength(routes.length);
    expect(inspection.ruleApplications.find(({ ruleId }) => ruleId === "HTTP-002").parameters.routes)
      .toEqual(expect.arrayContaining(routes));
    expect(inspection.ruleApplications.map(({ ruleId, parameters }) => [ruleId, parameters])
      .filter(([ruleId]) => ruleId.startsWith("HTTP-")).every(([, parameters]) => parameters !== undefined)).toBe(true);
    expect(inspection.analysis).toEqual({ status: "not-run" });
  });

  it("requires explicit module declarations and application-relative paths", () => {
    const missingUnit = configWithServer({ architecture: {
      ...createServerArchitecture({ units: ["orders"] }), fastify: fastify({ modules: {} }),
    } });
    invalidAt(missingUnit, "modules.orders");

    const traversal = configWithServer({ architecture: {
      ...createServerArchitecture({ units: ["orders"] }),
      fastify: fastify({ modules: { orders: "../outside/routes.ts" } }),
    } });
    invalidAt(traversal, "modules.orders");

    const privateRegistration = configWithServer({ architecture: {
      ...createServerArchitecture({ units: ["orders"] }),
      fastify: fastify({ modules: { orders: "src/modules/orders/presentation/routes.ts" } }),
    } });
    invalidAt(privateRegistration, "modules.orders");

    const routeTraversal = configWithServer({ architecture: {
      ...createServerArchitecture({ units: ["orders"] }),
      fastify: fastify({ routes: [{ ...fastify().routes[0], file: "src/../outside.ts" }] }),
    } });
    invalidAt(routeTraversal, "routes.0.file");
  });

  it("requires one valid application entry and a selected factory export", () => {
    const missing = configWithServer({ architecture: {
      ...createServerArchitecture({ units: ["orders"] }), fastify: fastify(),
    } });
    delete missing.applications.api.architecture.fastify.entry;
    expect(validateRepositoryModelConfig(missing)).toContainEqual(expect.objectContaining({
      field: "applications.api.architecture.fastify.entry", code: "required",
    }));
    expect(() => resolveRepositoryModel(missing)).toThrow();

    const invalid = configWithServer({ architecture: {
      ...createServerArchitecture({ units: ["orders"] }),
      fastify: fastify({ entry: { file: "../outside.ts", export: "buildApp" } }),
    } });
    invalidAt(invalid, "entry");
  });

  it("rejects duplicate local policies and malformed response status ranges", () => {
    const duplicate = configWithServer({ architecture: {
      ...createServerArchitecture({ units: ["orders"] }),
      fastify: fastify({ routes: [...fastify().routes, { ...fastify().routes[0] }] }),
    } });
    invalidAt(duplicate, "routes.1");

    const badSuccess = configWithServer({ architecture: {
      ...createServerArchitecture({ units: ["orders"] }),
      fastify: fastify({ routes: [{ ...fastify().routes[0], success: [{ status: 400, contentType: "application/json" }] }] }),
    } });
    expect(validateRepositoryModelConfig(badSuccess)).toContainEqual(expect.objectContaining({
      field: "applications.api.architecture.fastify.routes.0.success.0.status", code: "maximum",
    }));
    expect(() => resolveRepositoryModel(badSuccess)).toThrow();

    const badError = configWithServer({ architecture: {
      ...createServerArchitecture({ units: ["orders"] }),
      fastify: fastify({ routes: [{ ...fastify().routes[0], errors: [{ status: 399, contentType: "application/json" }] }] }),
    } });
    expect(validateRepositoryModelConfig(badError)).toContainEqual(expect.objectContaining({
      field: "applications.api.architecture.fastify.routes.0.errors.0.status", code: "minimum",
    }));
    expect(() => resolveRepositoryModel(badError)).toThrow();
  });

  it("keeps explicit registration and autoload declarations mutually complete", () => {
    const explicitWithDiscovery = configWithServer({ architecture: {
      ...createServerArchitecture({ units: ["orders"] }),
      fastify: fastify({ autoloadEntries: ["src/app/plugins/index.ts"] }),
    } });
    invalidAt(explicitWithDiscovery, "autoloadEntries");

    const autoloadWithoutDiscovery = configWithServer({ architecture: {
      ...createServerArchitecture({ units: ["orders"] }),
      fastify: fastify({ registration: "autoload" }),
    } });
    invalidAt(autoloadWithoutDiscovery, "autoloadEntries");

    const autoload = configWithServer({ architecture: {
      ...createServerArchitecture({ units: ["orders"] }),
      fastify: fastify({ registration: "autoload", autoloadEntries: ["src/app/plugins/**/*.ts"] }),
    } });
    valid(autoload);
  });

  it("allows explicit Node tests for server applications and rejects React Node tests", () => {
    valid(configWithServer({ testing: { runner: "node-test", environment: "node", files: ["tests/**/*.test.ts"] } }));
    const server = configWithServer({ testing: { runner: "node-test", environment: "node", files: ["tests/**/*.test.ts"] } });
    server.applications.api.testing = null;
    valid(server);

    const react = repositoryModelConfig({ servers: [], packages: [], unmanaged: [],
      apps: [{ id: "client", workspaceId: "client", root: "apps/client", units: ["orders"] }] });
    react.applications.client.testing = { runner: "node-test", environment: "node", files: ["tests/**/*.test.ts"] };
    invalidAt(react, "applications.client.testing");

    const traversingFiles = configWithServer({ testing: {
      runner: "node-test", environment: "node", files: ["../outside.test.ts"],
    } });
    invalidAt(traversingFiles, "applications.api.testing.files");
  });

  it("does not activate HTTP rules or invent Fastify policy when the declaration is absent", () => {
    const config = configWithServer();
    valid(config);
    const reference = getRepositoryModelReference(config);
    const app = reference.applications.find(({ id }) => id === "api");
    const inspection = inspectRepositoryModelPath(config,
      "services/api/src/modules/orders/presentation/routes.ts");
    expect(app.architecture.fastify).toBeUndefined();
    expect(app.ruleApplications.map(({ ruleId }) => ruleId).filter((id) => id.startsWith("HTTP-") ||
      ["SERVER-001", "SERVER-002", "TOOLING-010"].includes(id))).toEqual([]);
    expect(inspection.analysis).toEqual({ status: "not-run" });
  });
});
