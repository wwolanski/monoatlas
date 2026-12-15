import { describe, expect, it } from "vitest";

import { serverConfig, serverHttp } from "#tests/support/mutable-server-config.js";
import {
  authorRepositoryConfiguration,
  getDisabledHttpRuntimeOptions,
  getHttpRuntimeOptionsDefinition,
  getRepositoryModelReference,
  getRuleArchitectureMetadata,
  inspectRepositoryModelPath,
  previewHttpRuntimeOptions,
  previewRepositoryHttpRuntimeOptions,
  resolveRepositoryModel,
  validateRepositoryModelConfig,
} from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";


const fastify = (overrides = {}) => ({
  version: 1,
  registration: "explicit",
  options: getDisabledHttpRuntimeOptions(),
  entry: { file: "src/app/assembly/index.ts", export: "buildApp" },
  modules: { orders: "src/modules/orders/register-http.ts" },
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

function configWithServer({ units = ["orders"], architecture, testing = null }: {
  units?: string[]; architecture?: object; testing?: { runner: string; environment: string; files: string[] } | null;
} = {}) {
  const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units }] });
  if (architecture !== undefined) Object.assign(config.applications.api, { architecture });
  if (testing !== null) Object.assign(config.applications.api, { testing });
  return config;
}

function httpDecisions(authored: ReturnType<typeof authorRepositoryConfiguration>) {
  const http = authored.applications.api.architecture.extensions.http;
  if (!http || typeof http !== "object") throw new Error("Missing HTTP configuration");
  return http.decisions;
}

const valid = (config: object) => expect(validateRepositoryModelConfig(config)).toEqual([]);
const invalidAt = (config: object, fieldPart: string) => {
  const issues = validateRepositoryModelConfig(config);
  expect(issues.length).toBeGreaterThan(0);
  expect(issues.some(({ field }) => field.includes(fieldPart)), JSON.stringify(issues)).toBe(true);
  expect(() => resolveRepositoryModel(config)).toThrow("Invalid repository model:");
};

describe("Fastify architecture configuration", () => {
  it("round-trips an independent OpenAPI export entry and a logging bootstrap with their rule scopes", () => {
    const architecture = serverConfig({ units: ["orders"] });
    const openapiExport = { artifact: "dist/openapi.json", entry: { file: "src/app/assembly/openapi.ts", export: "exportOpenApi" } };
    architecture.fastify = serverHttp(architecture, { ...getDisabledHttpRuntimeOptions(), openapiExport });
    architecture.logging = { requests: true, redact: ["req.headers.cookie"], bootstrap: "src/app/bootstrap/main.ts" };
    const config = configWithServer({ architecture });
    const authored = authorRepositoryConfiguration(config);
    valid(authored);
    expect(httpDecisions(authored)["openapi-export"]).toEqual(openapiExport);
    expect(authored.applications.api.architecture.extensions.logging).toEqual(architecture.logging);
    expect(inspectRepositoryModelPath(authored, "services/api/src/app/assembly/openapi.ts").ruleApplications
      .map(({ ruleId }) => ruleId)).toContain("HTTP-032");
    const bootstrapRules = inspectRepositoryModelPath(authored, "services/api/src/app/bootstrap/main.ts").ruleApplications;
    expect(bootstrapRules.map(({ ruleId }) => ruleId)).toEqual(expect.arrayContaining(["HTTP-034", "HTTP-035"]));
    architecture.logging.bootstrap = "src/app/assembly/index.ts";
    invalidAt(config, "logging.bootstrap");
    architecture.logging.bootstrap = "src/app/bootstrap/main.ts";
    architecture.fastify.options.openapiExport!.entry!.file = "../other/src/openapi.ts";
    invalidAt(config, "openapiExport.entry.file");
  });

  it("requires complete explicit HTTP runtime choices and positive safe limiter parameters", () => {
    const architecture = serverConfig({ units: ["orders"] });
    architecture.fastify = serverHttp(architecture);
    const config = configWithServer({ architecture });
    const options: { rateLimit?: { max: number | string; timeWindowMs?: number } | null } = architecture.fastify.options;
    valid(config);
    delete options.rateLimit;
    invalidAt(config, "fastify.options.rateLimit");
    options.rateLimit = { max: 10 };
    invalidAt(config, "fastify.options.rateLimit.timeWindowMs");
    options.rateLimit.timeWindowMs = 100;
    for (const invalid of [0, -1, 0.5, "10", Number.MAX_SAFE_INTEGER + 1]) {
      options.rateLimit.max = invalid;
      invalidAt(config, "fastify.options.rateLimit.max");
    }
    options.rateLimit.max = 10;
    valid(config);
    Reflect.deleteProperty(architecture.fastify, "options");
    invalidAt(config, "fastify.options");
  });

  it("shares proposal values, option dependencies and semantic validation with the preview", () => {
    const baseline = getDisabledHttpRuntimeOptions();
    const { options } = getHttpRuntimeOptionsDefinition();
    const selection = { ...baseline, rateLimit: options.rateLimit.suggested };
    expect(previewHttpRuntimeOptions(baseline, selection)).toMatchObject({ version: 1, issues: [], changes: [{
      id: "rateLimit", before: null, after: { max: 100, timeWindowMs: 60_000 }, source: "application-declaration",
    }] });
    expect(previewHttpRuntimeOptions(selection, { ...selection, rateLimit: { timeWindowMs: 60_000, max: 100 } }).changes).toEqual([]);
    expect(previewHttpRuntimeOptions(selection, baseline).changes).toMatchObject([{ id: "rateLimit", after: null, source: "explicitly-disabled" }]);
    expect(previewHttpRuntimeOptions(baseline, { ...baseline, openapiPublication: options.openapiPublication.suggested }).issues)
      .toMatchObject([{ field: "after.openapiPublication", code: "invalid-http-option" }]);
    expect(previewHttpRuntimeOptions(baseline, { ...baseline, cors: { ...options.cors.suggested, origin: { value: "https://user@example.com" } } }).issues)
      .toMatchObject([{ field: "after.cors.origin.value", code: "invalid-http-option" }]);
  });

  it("resolves proxy and direct transport against the selected API's HTTP declaration", () => {
    const config = repositoryModelConfig();
    const api = config.applications.api.architecture;
    const unrelated = config.applications.worker.architecture;
    config.applications.storefront.transport = { api: "api", mode: "proxy" };
    invalidAt(config, "storefront.transport.api");
    api.fastify = serverHttp(api);
    valid(config);
    config.applications.storefront.transport.mode = "cors";
    unrelated.fastify = serverHttp(unrelated, { ...getDisabledHttpRuntimeOptions(), cors: getHttpRuntimeOptionsDefinition().options.cors.suggested });
    invalidAt(config, "storefront.transport.mode");
    api.fastify.options.cors = unrelated.fastify.options.cors;
    valid(config);
    expect(previewRepositoryHttpRuntimeOptions(config, "api", { ...api.fastify.options, cors: null })).toMatchObject({
      changes: [], ruleApplications: null, issues: [{ code: "transport-cors-required" }],
    });
  });

  it("joins the option preview, inspection and registry through the same obligation", () => {
    const config = repositoryModelConfig();
    const api = config.applications.api.architecture;
    const limiter = { max: 9, timeWindowMs: 200 };
    const options = { ...getDisabledHttpRuntimeOptions(), rateLimit: limiter };
    api.fastify = serverHttp(api, options);
    const authored = authorRepositoryConfiguration(config);
    const proposed = { ...httpDecisions(authored) };
    Reflect.deleteProperty(proposed, "openapi-import");
    proposed["rate-limit"] = { ...limiter, max: 12 };
    const preview = previewRepositoryHttpRuntimeOptions(authored, "api", proposed);
    expect(preview.issues).toEqual([]);
    expect(preview.target).toMatchObject({ owner: { kind: "application", applicationId: "api" }, manifest: "services/api/package.json" });
    expect(preview.ruleApplications!.change).toHaveLength(1);
    const [change] = preview.ruleApplications!.change;
    expect(change).toMatchObject({ ruleId: "HTTP-014", before: { parameters: { max: 9 } }, after: { parameters: { max: 12 } } });
    expect(change.before!.id).toBe(change.after!.id);
    const inspect = inspectRepositoryModelPath(authored, preview.target!.entry);
    expect(inspect.ruleApplications).toEqual(expect.arrayContaining([expect.objectContaining({ id: change.id })]));
    expect(getRuleArchitectureMetadata(change.ruleId).httpOption).toMatchObject({ id: "rate-limit", module: "http", scope: "application" });
    expect(preview.changes[0]).toMatchObject({ id: "rate-limit", path: "applications.api.architecture.extensions.http.decisions.rate-limit" });
    expect(previewRepositoryHttpRuntimeOptions(authored, "api", { ...proposed, rateLimit: limiter }).issues)
      .toEqual([expect.objectContaining({ code: "duplicate-http-decision" })]);
  });
  it("accepts the reserved module-root HTTP entry and a separate business index", () => {
    const architecture = {
      ...serverConfig({ units: ["orders"], entries: { public: "module-api.ts" } }),
      fastify: fastify({ modules: { orders: "src/modules/orders/register-http.ts" } }),
    };
    valid(configWithServer({ architecture }));

    const invalid = structuredClone(architecture);
    invalid.fastify.modules.orders = "src/modules/orders/module-api.ts";
    invalidAt(configWithServer({ architecture: invalid }), "modules.orders");

    const withoutHttpSelection = { ...serverConfig({ units: ["orders"] }), fastify: fastify({ modules: {} }) };
    valid(configWithServer({ architecture: withoutHttpSelection }));
  });

  it("accepts complete explicit route and module contracts and preserves them in inspection", () => {
    const routes = [
      ...fastify().routes,
      { ...fastify().routes[0], file: "src/modules/orders/presentation/other-routes.ts", method: "PUT", url: "/orders/:id/status" },
    ];
    const architecture = { ...serverConfig({ units: ["orders"] }), fastify: fastify({ routes }) };
    const config = configWithServer({ architecture, testing: {
      runner: "node-test", environment: "node", files: ["tests/**/*.test.ts"],
    } });
    valid(config);

    const app = getRepositoryModelReference(config).applications[0];
    const inspection = inspectRepositoryModelPath(config,
      "services/api/src/modules/orders/presentation/routes.ts");
    expect((app.architecture as ReturnType<typeof serverConfig>).fastify).toEqual(architecture.fastify);
    expect(app.testing).toEqual(config.applications.api.testing);
    expect(inspection.ruleApplications.map(({ ruleId }) => ruleId)).toEqual(
      expect.arrayContaining(["HTTP-001", "HTTP-002", "HTTP-003", "HTTP-004", "HTTP-005", "HTTP-006"]));
    const bodyApplications = app.ruleApplications.filter(({ ruleId, repositoryScope }) =>
      ruleId === "HTTP-002" && repositoryScope.kind === "business-unit" && repositoryScope.unitId === "orders");
    expect(bodyApplications).toHaveLength(routes.length);
    expect(new Set(bodyApplications.map(({ id }) => id)).size).toBe(routes.length);
    for (const application of bodyApplications) expect(application).toMatchObject({ parameters: { routes: [expect.anything()] } });
    expect(inspection.ruleApplications.find(({ ruleId }) => ruleId === "HTTP-002"))
      .toMatchObject({ parameters: { routes: [routes[0]] } });
    expect(inspection.ruleApplications.filter(({ ruleId }) => ruleId.startsWith("HTTP-"))
      .every(item => "parameters" in item && item.parameters !== undefined)).toBe(true);
    expect(inspection.analysis).toEqual({ status: "not-run" });
  });

  it("allows an empty module selection and validates selected module paths", () => {
    const emptySelection = configWithServer({ architecture: {
      ...serverConfig({ units: ["orders"] }), fastify: fastify({ modules: {} }),
    } });
    valid(emptySelection);

    const traversal = configWithServer({ architecture: {
      ...serverConfig({ units: ["orders"] }),
      fastify: fastify({ modules: { orders: "../outside/routes.ts" } }),
    } });
    invalidAt(traversal, "modules.orders");

    const privateRegistration = configWithServer({ architecture: {
      ...serverConfig({ units: ["orders"] }),
      fastify: fastify({ modules: { orders: "src/modules/orders/presentation/routes.ts" } }),
    } });
    invalidAt(privateRegistration, "modules.orders");

    const routeTraversal = configWithServer({ architecture: {
      ...serverConfig({ units: ["orders"] }),
      fastify: fastify({ routes: [{ ...fastify().routes[0], file: "src/../outside.ts" }] }),
    } });
    invalidAt(routeTraversal, "routes.0.file");
  });

  it("requires one valid application entry and a selected factory export", () => {
    const missing = configWithServer({ architecture: {
      ...serverConfig({ units: ["orders"] }), fastify: fastify(),
    } });
    Reflect.deleteProperty(missing.applications.api.architecture.fastify!, "entry");
    expect(validateRepositoryModelConfig(missing)).toContainEqual(expect.objectContaining({
      field: "applications.api.architecture.fastify.entry", code: "required",
    }));
    expect(() => resolveRepositoryModel(missing)).toThrow("Invalid repository model:");

    const invalid = configWithServer({ architecture: {
      ...serverConfig({ units: ["orders"] }),
      fastify: fastify({ entry: { file: "../outside.ts", export: "buildApp" } }),
    } });
    invalidAt(invalid, "entry");
  });

  it("rejects duplicate local policies and malformed response status ranges", () => {
    const duplicate = configWithServer({ architecture: {
      ...serverConfig({ units: ["orders"] }),
      fastify: fastify({ routes: [...fastify().routes, { ...fastify().routes[0] }] }),
    } });
    invalidAt(duplicate, "routes.1");

    const badSuccess = configWithServer({ architecture: {
      ...serverConfig({ units: ["orders"] }),
      fastify: fastify({ routes: [{ ...fastify().routes[0], success: [{ status: 400, contentType: "application/json" }] }] }),
    } });
    expect(validateRepositoryModelConfig(badSuccess)).toContainEqual(expect.objectContaining({
      field: "applications.api.architecture.fastify.routes.0.success.0.status", code: "maximum",
    }));
    expect(() => resolveRepositoryModel(badSuccess)).toThrow("Invalid repository model:");

    const badError = configWithServer({ architecture: {
      ...serverConfig({ units: ["orders"] }),
      fastify: fastify({ routes: [{ ...fastify().routes[0], errors: [{ status: 399, contentType: "application/json" }] }] }),
    } });
    expect(validateRepositoryModelConfig(badError)).toContainEqual(expect.objectContaining({
      field: "applications.api.architecture.fastify.routes.0.errors.0.status", code: "minimum",
    }));
    expect(() => resolveRepositoryModel(badError)).toThrow("Invalid repository model:");
  });

  it("keeps explicit registration and autoload declarations mutually complete", () => {
    const explicitWithDiscovery = configWithServer({ architecture: {
      ...serverConfig({ units: ["orders"] }),
      fastify: fastify({ autoloadEntries: ["src/app/plugins/index.ts"] }),
    } });
    invalidAt(explicitWithDiscovery, "autoloadEntries");

    const autoloadWithoutDiscovery = configWithServer({ architecture: {
      ...serverConfig({ units: ["orders"] }),
      fastify: fastify({ registration: "autoload" }),
    } });
    invalidAt(autoloadWithoutDiscovery, "autoloadEntries");

    const autoload = configWithServer({ architecture: {
      ...serverConfig({ units: ["orders"] }),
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
    expect((app!.architecture as ReturnType<typeof serverConfig>).fastify).toBeUndefined();
    expect(app!.ruleApplications.map(({ ruleId }) => ruleId).filter((id) => id.startsWith("HTTP-") ||
      ["SERVER-001", "SERVER-002", "TOOLING-010"].includes(id))).toEqual(["HTTP-009"]);
    expect(inspection.analysis).toEqual({ status: "not-run" });
  });
});
