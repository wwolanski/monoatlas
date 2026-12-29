/*
 * @scenario-id monoatlas-analyzer-changes-monorepo-contract
 * @targets package:analyzer
 * @scenario plans an explicit package subpath and preserves existing package exports
 * @flow Open a temporary repository → plan or apply the declared change → inspect files and recovery evidence.
 * @expect The analyzer reports the verified result: plans an explicit package subpath and preserves existing package exports
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { makeSteps } from "#src/features/changes/infrastructure/workspace/change-execution.js";
import { readFixtureYaml, readManifest } from "#tests/support/changes-documents.js";
import {
  type AuthoredRepositoryConfig, type RepositoryModelConfig, authorRepositoryConfiguration,
  createServerArchitecture,
  createServerSchedule,
  createServerSeedDesign,
  createServerSeedProject,
  createServerWorkers,
} from "@monoatlas/analyzer/architecture";
import { planRepositoryChange, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import { type FixtureConfig, repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { projectFastifyOptions } from "../../../src/features/seed/domain/generation/fastify-option-projection.js";

const roots: string[] = [];
const contract = {
  kind: "contracts" as const,
  distribution: "source" as const,
  entries: { ".": { source: "src/index.ts", capabilities: ["browser" as const, "node" as const], kind: "types" as const } },
};

type Options = NonNullable<Parameters<typeof projectFastifyOptions>[0]>;
function fastifyArchitecture(options: { -readonly [K in keyof Options]: Options[K] }) {
  return {
    version: 1,
    registration: "explicit",
    options,
    entry: { file: "src/app.ts", export: "buildApp" },
    modules: { orders: "src/modules/orders/register-http.ts" },
    autoloadEntries: [],
    routes: [],
  };
}

function writeManagedHttpTestFixtures(root: string, architecture: { fastify: { options: Options }; directories: { tests: string } }) {
  const fixtures = projectFastifyOptions(architecture.fastify.options).testFixtures;
  const environment = `const environment = Object.fromEntries(${JSON.stringify(Object.entries(fixtures.environment))});`;
  const source = [
    "// monoatlas:managed-http-test-environment:v1",
    environment,
    "// monoatlas:managed-rate-limit-test:v1",
    fixtures.rateLimit,
    "// monoatlas:managed-rate-limit-test:v1:end",
    "",
  ].join("\n");
  write(root, `services/api/${architecture.directories.tests}/integration/server-runtime.integration.test.ts`, source);
}

function write(root: string, relative: string, contents: string) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-monorepo-contract-"));
  roots.push(root);
  const config = repositoryModelConfig({
    apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: [] }],
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }],
    packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] }],
    unmanaged: [],
  });
  config.packages.contracts.contract = structuredClone(contract);
  write(root, ".monoatlas/config.yaml", stringify(config));
  write(root, "package.json", `${JSON.stringify({ name: "fixture", private: true, workspaces: ["apps/*", "services/*", "packages/*"] }, null, 2)}\n`);
  write(root, "packages/contracts/package.json", `${JSON.stringify({ name: "@example/contracts", type: "module",
    exports: { ".": { types: "./src/index.ts", import: "./src/index.ts", default: "./src/index.ts" }, "./existing": "./src/existing.ts" } }, null, 2)}\n`);
  write(root, "services/api/package.json", `${JSON.stringify({ name: "@example/api", private: true }, null, 2)}\n`);
  return root;
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("monorepo contract changes", () => {
  it("routes canonical package edits through the owning include and rejects its stale fingerprint", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-canonical-package-include-"));
    roots.push(root);
    const config = repositoryModelConfig({
      apps: [], servers: [], unmanaged: [],
      packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] }],
    });
    config.packages.contracts.contract = structuredClone(contract);
    const { packages, ...rootContract } = authorRepositoryConfiguration(config);
    fs.mkdirSync(path.join(root, ".monoatlas/config"), { recursive: true });
    write(root, ".monoatlas/config.yaml", `# Canonical repository choices.\n${stringify(rootContract)}packages: !include config/packages.yaml\n`);
    write(root, ".monoatlas/config/packages.yaml", `# Package decisions remain in their owner file.\n${stringify(packages)}`);
    write(root, "packages/contracts/package.json", `${JSON.stringify({ name: "@example/contracts", type: "module",
      exports: { ".": { types: "./src/index.ts", import: "./src/index.ts", default: "./src/index.ts" } } }, null, 2)}\n`);

    const plan = planRepositoryChange({ root, change: { kind: "add-subpath", packageId: "contracts", subpath: "./http",
      entry: { source: "src/http.ts", capabilities: ["browser", "node"], kind: "runtime" } } });

    expect(plan.status).toBe("requires-work");
    expect(plan.preconditions).toContainEqual(expect.objectContaining({ path: ".monoatlas/config/packages.yaml", kind: "file" }));
    expect((plan.targetContract as AuthoredRepositoryConfig).architectureVersion).toBe(3);
    expect((plan.targetContract as AuthoredRepositoryConfig).packages.contracts.architecture.decisions.contract!.entries["./http"])
      .toEqual({ source: "src/http.ts", capabilities: ["browser", "node"], kind: "runtime" });
    expect(plan.monorepoChange!.configurationPaths).toContainEqual([
      "packages", "contracts", "architecture", "decisions", "contract", "entries", "./http",
    ]);
    const steps = makeSteps(root, plan);
    const configStep = steps.find(({ path: target }) => target === ".monoatlas/config/packages.yaml");
    expect(configStep!.after!).toContain("# Package decisions remain in their owner file.");
    expect(readFixtureYaml<AuthoredRepositoryConfig["packages"]>(configStep!.after!).contracts.architecture.decisions.contract!.entries["./http"])
      .toEqual({ source: "src/http.ts", capabilities: ["browser", "node"], kind: "runtime" });

    fs.appendFileSync(path.join(root, ".monoatlas/config/packages.yaml"), "# changed after review\n");
    expect(() => makeSteps(root, plan)).toThrow("Configuration source changed: .monoatlas/config/packages.yaml");
  });

  it("plans an explicit package subpath and preserves existing package exports", () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: { kind: "add-subpath", packageId: "contracts", subpath: "./http",
      entry: { source: "src/http.ts", capabilities: ["browser", "node"], kind: "runtime" } } });

    expect(plan.status).toBe("requires-work");
    expect(plan.scope).toEqual({ kind: "package", packageId: "contracts", path: "packages/contracts" });
    expect((plan.targetContract as RepositoryModelConfig).packages.contracts.contract!.entries["./http"])
      .toEqual({ source: "src/http.ts", capabilities: ["browser", "node"], kind: "runtime" });
    const manifest = readManifest(plan.operations.find((operation) => operation.path === "packages/contracts/package.json")!.contents!);
    expect(manifest.exports["./http"]).toEqual({ types: "./src/http.ts", import: "./src/http.ts", default: "./src/http.ts" });
    expect(manifest.exports["./existing"]).toBe("./src/existing.ts");
    expect(plan.tasks.map(({ code }) => code)).toEqual(expect.arrayContaining(["implement-package-subpath", "integrate-package-subpath-consumers"]));
  });

  it("plans package roles, capabilities, and an explicit complete contract with implementation tasks", () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: { kind: "configure-package", packageId: "contracts",
      capabilities: ["browser", "node", "tooling"], contract: { ...contract, kind: "pure" },
      policy: { layout: "auto", layers: { domain: "src/domain", application: "src/application" } } } });

    expect(plan.status).toBe("requires-work");
    expect(plan.targetContract.packages.contracts).toMatchObject({ capabilities: ["browser", "node", "tooling"],
      contract: { kind: "pure" }, policy: { enabled: true, layout: "auto", layers: { domain: "src/domain", application: "src/application" } } });
    expect(plan.tasks.map(({ code }) => code)).toEqual(expect.arrayContaining(["verify-package-implementation", "integrate-package-contract"]));
  });

  it("plans server architecture as contract-only work with integration verification", () => {
    const root = fixture();
    const architecture = { ...createServerArchitecture({ units: ["orders"] }), fastify: fastifyArchitecture({
      cors: null, rateLimit: null, helmet: false, multipart: null, jwt: null,
      openapiExport: null, openapiPublication: null,
    }) };
    const plan = planRepositoryChange({ root, change: { kind: "configure-server", application: "api", architecture } });
    expect(plan).toMatchObject({ status: "requires-work", scope: { kind: "application", application: "api", path: "services/api" },
      targetContract: { applications: { api: { architecture } } } });
    expect(plan.tasks.map(({ code }) => code)).toEqual(expect.arrayContaining(["wire-server-architecture", "verify-server-integration"]));
  });

  it("plans authored server and package architecture changes using the canonical owner fields", () => {
    const root = fixture();
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const profile = readFixtureYaml<FixtureConfig<never, "api">>(fs.readFileSync(configPath, "utf8"));
    const authored = authorRepositoryConfiguration(profile);
    fs.writeFileSync(configPath, stringify(authored));
    const server = structuredClone(authored.applications.api.architecture);
    Object.assign(server.extensions, { schedule: createServerSchedule(profile.applications.api.architecture) });
    const serverRequest = { kind: "configure-server", application: "api", architecture: server };
    const serverPlan = planRepositoryChange({ root, change: serverRequest });
    expect(serverPlan.change).toEqual(serverRequest);
    expect(serverPlan.blockers).toEqual([]);
    expect(readFixtureYaml<AuthoredRepositoryConfig>(makeSteps(root, serverPlan).find(({ path: target }) => target === ".monoatlas/config.yaml")!.after!)
      .applications.api.architecture.extensions.schedule).toEqual(server.extensions.schedule);

    const pkg = structuredClone(authored.packages.contracts.architecture);
    Object.assign(pkg.decisions, { layout: "auto" });
    const packageRequest = { kind: "configure-package", packageId: "contracts", architecture: pkg };
    const packagePlan = planRepositoryChange({ root, change: packageRequest });
    expect(packagePlan.change).toEqual(packageRequest);
    expect(packagePlan.blockers).toEqual([]);
    expect(readFixtureYaml<AuthoredRepositoryConfig>(makeSteps(root, packagePlan).find(({ path: target }) => target === ".monoatlas/config.yaml")!.after!)
      .packages.contracts.architecture).toEqual(pkg);
  });

  it.each([false, true])("plans HTTP options with injected environment: %s", (injected) => {
    const root = fixture();
    const architecture = { ...createServerArchitecture({ units: ["orders"] }), fastify: fastifyArchitecture({ cors: null, rateLimit: null, helmet: false, multipart: null,
      jwt: null, openapiExport: null, openapiPublication: null }) };
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = readFixtureYaml<{ applications: { api: { architecture: object } } }>(fs.readFileSync(configPath, "utf8"));
    config.applications.api.architecture = architecture;
    fs.writeFileSync(configPath, stringify(config));
    writeManagedHttpTestFixtures(root, architecture);
    write(root, "services/api/src/app.ts", [
      'import Fastify from "fastify";',
      "",
      ...(injected ? ["interface AppOptions { environment?: NodeJS.ProcessEnv; }"] : []),
      injected ? "export async function buildApp(options: AppOptions = {}) {" : "export async function buildApp() {",
      "  const app = Fastify();",
      "  // monoatlas:managed-http-options:v1",
      "  // monoatlas:managed-http-options:v1:end",
      "  app.register(registerOrders);",
      "  return app;",
      "}",
      "",
    ].join("\n"));

    const nextArchitecture = structuredClone(architecture);
    nextArchitecture.fastify.options.rateLimit = { max: 42, timeWindowMs: 30000 };
    nextArchitecture.fastify.options.cors = { origin: { env: "CORS_ORIGIN" }, credentials: false, rejectInvalidOrigin: true };
    nextArchitecture.fastify.options.helmet = true;
    nextArchitecture.fastify.options.multipart = { fileSize: 1_048_576, files: 1, fields: 10, parts: 11,
      fieldSize: 16_384, fieldNameSize: 100, throwFileSizeLimit: true };
    nextArchitecture.fastify.options.jwt = { secretEnv: "JWT_SECRET" };
    const plan = planRepositoryChange({ root, change: { kind: "configure-server", application: "api", architecture: nextArchitecture } });
    expect(plan).toMatchObject({ status: "requires-work", scope: { kind: "application", application: "api" } });
    expect(plan.operations).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "update-file", path: "services/api/package.json" }),
      expect.objectContaining({ kind: "update-file", path: "services/api/src/app.ts" }),
      expect.objectContaining({ kind: "update-file", path: "services/api/tests/integration/server-runtime.integration.test.ts" }),
    ]));
    expect(readManifest(plan.operations.find(({ path: target }) => target === "services/api/package.json")!.contents!).dependencies)
      .toMatchObject({ "@fastify/rate-limit": "11.2.1", "@fastify/cors": "11.3.1", "@fastify/helmet": "13.2.0",
        "@fastify/multipart": "10.1.6", "@fastify/jwt": "10.2.6" });
    const sourceUpdate = plan.operations.find(({ path: target }) => target === "services/api/src/app.ts")!.contents!;
    const testUpdate = plan.operations.find(({ path: target }) => target === "services/api/tests/integration/server-runtime.integration.test.ts")!.contents!;
    expect(sourceUpdate).toContain("    max: 42,\n    timeWindow: 30000,");
    expect(testUpdate).toContain('["x-ratelimit-limit"]), "42"');
    expect(sourceUpdate).toContain(injected ? "(options.environment ?? process.env).CORS_ORIGIN" : "process.env.CORS_ORIGIN");
    expect(sourceUpdate).toContain("app.register(fastifyCors");
    expect(sourceUpdate).toContain("app.register(fastifyHelmet);");
    expect(sourceUpdate).toContain("app.register(fastifyMultipart");
    expect(sourceUpdate).toContain("app.register(fastifyJwt");
    expect(plan.tasks.map(({ code }) => code)).toContain("verify-http-runtime-options");
    expect(plan.tasks.map(({ code }) => code)).not.toContain("wire-server-architecture");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
  });

  it("leaves custom Fastify runtime wiring for manual implementation", () => {
    const root = fixture();
    const architecture = { ...createServerArchitecture({ units: ["orders"] }), fastify: fastifyArchitecture({
      cors: null, rateLimit: null, helmet: false, multipart: null, jwt: null,
      openapiExport: null, openapiPublication: null,
    }) };
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = readFixtureYaml<{ applications: { api: { architecture: object } } }>(fs.readFileSync(configPath, "utf8"));
    config.applications.api.architecture = architecture;
    fs.writeFileSync(configPath, stringify(config));
    write(root, "services/api/src/app.ts", [
      'import Fastify from "fastify";',
      "",
      "export async function buildApp() {",
      "  const app = Fastify();",
      "  registerCustomRuntimeOptions(app);",
      "  app.register(registerOrders);",
      "  return app;",
      "}",
      "",
    ].join("\n"));

    const nextArchitecture = structuredClone(architecture);
    nextArchitecture.fastify.options.rateLimit = { max: 42, timeWindowMs: 30000 };
    const plan = planRepositoryChange({ root, change: { kind: "configure-server", application: "api", architecture: nextArchitecture } });

    expect(plan.operations.map(({ path: target }) => target)).toEqual([".monoatlas/config.yaml"]);
    expect(plan.tasks.map(({ code }) => code)).toContain("configure-http-runtime-options");
    expect(plan.tasks.map(({ code }) => code)).not.toContain("install-dependencies");
  });

  it("updates parameters only for the exact managed limiter registration", () => {
    const root = fixture();
    const architecture = { ...createServerArchitecture({ units: ["orders"] }), fastify: fastifyArchitecture({
      cors: null, rateLimit: { max: 10, timeWindowMs: 1000 }, helmet: false, multipart: null, jwt: null,
      openapiExport: null, openapiPublication: null,
    }) };
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = readFixtureYaml<{ applications: { api: { architecture: object } } }>(fs.readFileSync(configPath, "utf8"));
    config.applications.api.architecture = architecture;
    fs.writeFileSync(configPath, stringify(config));
    writeManagedHttpTestFixtures(root, architecture);
    const manifestPath = path.join(root, "services/api/package.json");
    const manifest = readManifest(fs.readFileSync(manifestPath, "utf8"));
    manifest.dependencies = { "@fastify/rate-limit": "11.2.1" };
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    write(root, "services/api/src/app.ts", [
      'import Fastify from "fastify";',
      'import fastifyRateLimit from "@fastify/rate-limit";',
      "",
      "export async function buildApp() {",
      "  const app = Fastify();",
      "  // monoatlas:managed-http-options:v1",
      "  app.register(fastifyRateLimit, {",
      "    max: 10,",
      "    timeWindow: 1000,",
      '    errorResponseBuilder: () => ({ statusCode: 429, code: "RATE_LIMITED", message: "Too many requests." }),',
      "  });",
      "  // monoatlas:managed-http-options:v1:end",
      "  app.register(registerOrders);",
      "  return app;",
      "}",
      "",
    ].join("\n"));

    const nextArchitecture = structuredClone(architecture);
    nextArchitecture.fastify.options.rateLimit = { max: 20, timeWindowMs: 5000 };
    const plan = planRepositoryChange({ root, change: { kind: "configure-server", application: "api", architecture: nextArchitecture } });
    const sourceUpdate = plan.operations.find(({ path: target }) => target === "services/api/src/app.ts");
    const testUpdate = plan.operations.find(({ path: target }) => target === "services/api/tests/integration/server-runtime.integration.test.ts");

    expect(sourceUpdate?.contents).toContain("    max: 20,\n    timeWindow: 5000,");
    expect(testUpdate?.contents).toContain('["x-ratelimit-limit"]), "20"');
    expect(testUpdate?.contents).toContain("context.mock.timers.setTime(5001);");
    expect(plan.operations.some(({ path: target }) => target === "services/api/package.json")).toBe(false);

    const testPath = "services/api/tests/integration/server-runtime.integration.test.ts";
    const customizedTest = fs.readFileSync(path.join(root, testPath), "utf8").replace("context.mock.timers.setTime(1001);", "context.mock.timers.setTime(1000);");
    write(root, testPath, customizedTest);
    const manualPlan = planRepositoryChange({ root, change: { kind: "configure-server", application: "api", architecture: nextArchitecture } });
    expect(manualPlan.operations.some(({ path: target }) => ["services/api/src/app.ts", testPath].includes(target))).toBe(false);
    expect(manualPlan.tasks.map(({ code }) => code)).toContain("configure-http-runtime-options");
  });

  it("disables a managed limiter while retaining its dependency for explicit review", () => {
    const root = fixture();
    const architecture = { ...createServerArchitecture({ units: ["orders"] }), fastify: fastifyArchitecture({
      cors: null, rateLimit: { max: 10, timeWindowMs: 1000 }, helmet: false, multipart: null, jwt: null,
      openapiExport: null, openapiPublication: null,
    }) };
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = readFixtureYaml<{ applications: { api: { architecture: object } } }>(fs.readFileSync(configPath, "utf8"));
    config.applications.api.architecture = architecture;
    fs.writeFileSync(configPath, stringify(config));
    writeManagedHttpTestFixtures(root, architecture);
    const manifestPath = path.join(root, "services/api/package.json");
    const manifest = readManifest(fs.readFileSync(manifestPath, "utf8"));
    manifest.dependencies = { "@fastify/rate-limit": "11.2.1" };
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    write(root, "services/api/src/app.ts", [
      'import Fastify from "fastify";',
      'import fastifyRateLimit from "@fastify/rate-limit";',
      "",
      "export async function buildApp() {",
      "  const app = Fastify();",
      "  // monoatlas:managed-http-options:v1",
      "  app.register(fastifyRateLimit, {",
      "    max: 10,",
      "    timeWindow: 1000,",
      '    errorResponseBuilder: () => ({ statusCode: 429, code: "RATE_LIMITED", message: "Too many requests." }),',
      "  });",
      "  // monoatlas:managed-http-options:v1:end",
      "  app.register(registerOrders);",
      "  return app;",
      "}",
      "",
    ].join("\n"));

    const nextArchitecture = structuredClone(architecture);
    nextArchitecture.fastify.options.rateLimit = null;
    const plan = planRepositoryChange({ root, change: { kind: "configure-server", application: "api", architecture: nextArchitecture } });
    const sourceUpdate = plan.operations.find(({ path: target }) => target === "services/api/src/app.ts");
    const testUpdate = plan.operations.find(({ path: target }) => target === "services/api/tests/integration/server-runtime.integration.test.ts");
    expect(sourceUpdate?.contents).not.toContain("fastifyRateLimit");
    expect(testUpdate?.contents).not.toContain('"x-ratelimit-limit"');
    expect(plan.operations.some(({ path: target }) => target === "services/api/package.json")).toBe(false);
    expect(plan.tasks.map(({ code }) => code)).toContain("review-http-runtime-dependency");
  });

  it("updates generated schedule and worker registrations when their declarations change", () => {
    const root = fixture();
    const baseArchitecture = createServerArchitecture({ units: ["orders"] });
    const schedule = { ...createServerSchedule(baseArchitecture), jobs: [{ id: "order-cleanup", handler: { module: "orders", export: "runOrderCleanup" }, schedule: { everyMs: 60000 } }] };
    const workers = { ...createServerWorkers(baseArchitecture), queues: ["order-events"], consumers: [{ id: "order-handler", queue: "order-events", handler: { module: "orders", export: "handleOrder" } }] };
    const design = createServerSeedDesign({ applicationId: "api", root: "services/api", units: ["orders"],
      schedule: true, workers: true });
    const project = createServerSeedProject(design, { schedule, workers });
    const architecture = project.architecture as typeof project.architecture & { schedule: typeof schedule; workers: typeof workers };
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = readFixtureYaml<{ applications: { api: { architecture: object } } }>(fs.readFileSync(configPath, "utf8"));
    config.applications.api.architecture = architecture;
    fs.writeFileSync(configPath, stringify(config));
    for (const kind of ["schedule", "workers"] as const) {
      const registration = project.entries.find(({ path: target }) => target ===
        `services/api/${architecture[kind].entry.file}`);
      expect(registration).toBeDefined();
      write(root, registration!.path, registration!.content!);
    }

    const nextArchitecture = structuredClone(architecture);
    nextArchitecture.schedule.jobs[0].schedule.everyMs = 30000;
    nextArchitecture.workers.queues = ["order-priority-events"];
    nextArchitecture.workers.consumers[0].queue = "order-priority-events";
    const plan = planRepositoryChange({ root, change: { kind: "configure-server", application: "api", architecture: nextArchitecture } });
    const scheduleUpdate = plan.operations.find(({ path: target }) => target === `services/api/${architecture.schedule.entry.file}`);
    const workersUpdate = plan.operations.find(({ path: target }) => target === `services/api/${architecture.workers.entry.file}`);

    expect(scheduleUpdate?.contents).toContain('"everyMs": 30000');
    expect(workersUpdate?.contents).toContain('queue: "order-priority-events"');
    expect(plan.tasks.map(({ code }) => code)).toContain("verify-server-background-runtime");
    expect(plan.tasks.map(({ code }) => code)).not.toContain("wire-server-architecture");
  });

  it("leaves custom schedule entries for review without partially applying other background changes", () => {
    const root = fixture();
    const baseArchitecture = createServerArchitecture({ units: ["orders"] });
    const schedule = { ...createServerSchedule(baseArchitecture), jobs: [{ id: "order-cleanup", handler: { module: "orders", export: "runOrderCleanup" }, schedule: { everyMs: 60000 } }] };
    const workers = { ...createServerWorkers(baseArchitecture), queues: ["order-events"], consumers: [{ id: "order-handler", queue: "order-events", handler: { module: "orders", export: "handleOrder" } }] };
    const design = createServerSeedDesign({ applicationId: "api", root: "services/api", units: ["orders"],
      schedule: true, workers: true });
    const project = createServerSeedProject(design, { schedule, workers });
    const architecture = project.architecture as typeof project.architecture & { schedule: typeof schedule; workers: typeof workers };
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = readFixtureYaml<{ applications: { api: { architecture: object } } }>(fs.readFileSync(configPath, "utf8"));
    config.applications.api.architecture = architecture;
    fs.writeFileSync(configPath, stringify(config));
    const scheduleEntry = project.entries.find(({ path: target }) => target ===
      `services/api/${architecture.schedule.entry.file}`);
    const workersEntry = project.entries.find(({ path: target }) => target ===
      `services/api/${architecture.workers.entry.file}`);
    write(root, scheduleEntry!.path, `${scheduleEntry!.content}// local customization\n`);
    write(root, workersEntry!.path, workersEntry!.content!);

    const nextArchitecture = structuredClone(architecture);
    nextArchitecture.schedule.jobs[0].schedule.everyMs = 30000;
    nextArchitecture.workers.consumers[0].queue = "order-priority-events";
    const plan = planRepositoryChange({ root, change: { kind: "configure-server", application: "api", architecture: nextArchitecture } });

    expect(plan.operations.some(({ path: target }) => target === scheduleEntry!.path || target === workersEntry!.path)).toBe(false);
    expect(plan.tasks.map(({ code }) => code)).toContain("configure-server-background-runtime");
  });

  it("rejects policy disablement, duplicate public keys, and invalid capability combinations", () => {
    const root = fixture();
    expect(() => planRepositoryChange({ root, change: { kind: "configure-package", packageId: "contracts", policy: { enabled: false } } }))
      .toThrow("separate policy review");
    expect(() => planRepositoryChange({ root, change: { kind: "configure-package", packageId: "contracts", policy: { enforcePublicImports: false } } }))
      .toThrow("enforcePublicImports requires a separate policy review");
    const duplicate = planRepositoryChange({ root, change: { kind: "add-subpath", packageId: "contracts", subpath: "./existing",
      entry: { source: "src/existing.ts", capabilities: ["browser", "node"], kind: "runtime" } } });
    expect(duplicate.status).toBe("blocked");
    expect(duplicate.blockers).toContainEqual(expect.objectContaining({ code: "package-export-conflict" }));
    const invalid = planRepositoryChange({ root, change: { kind: "configure-package", packageId: "contracts", capabilities: ["browser"],
      contract: { ...contract, entries: { ".": { source: "src/index.ts", capabilities: ["node"], kind: "types" } } } } });
    expect(invalid.status).toBe("blocked");
    expect(invalid.blockers).toContainEqual(expect.objectContaining({ code: "target-contract-invalid" }));
  });
});
