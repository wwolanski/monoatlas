/*
 * @scenario-id monoatlas-analyzer-repository-fastify-facts
 * @targets package:analyzer
 * @scenario tracks Fastify factory and receiver aliases while ignoring unrelated and shadowed methods
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: tracks Fastify factory and receiver aliases while ignoring unrelated and shadowed methods
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { evaluateFastifyArchitecture } from "#src/features/architecture/domain/fastify-contract.js";
import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { collectFastifyFacts } from "#src/features/repository/composition/operations/typescript-observations.js";

const roots: string[] = [];

function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-fastify-facts-"));
  roots.push(root);
  return root;
}

function write(root: string, relative: string, source: string) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, source);
  return relative;
}

type FastifyFacts = ReturnType<typeof collectFastifyFacts>;
type FastifyApplication = NonNullable<NonNullable<Parameters<typeof collectFastifyFacts>[0]>["application"]>;
type Evaluation = Parameters<typeof evaluateFastifyArchitecture>[0];
type FastifyFixture = {
  entry: { file: string; export: string }; version?: number; registration?: string;
  options?: object; modules?: Record<string, string>; autoloadEntries?: string[]; routes?: object[];
};
function evaluateFixtureFastifyArchitecture(input: Omit<Evaluation, "application"> & { application: FastifyApplication }) {
  return evaluateFastifyArchitecture(input as Evaluation);
}
function app() {
  const architecture = createServerArchitecture();
  return {
    id: "api",
    root: "apps/api",
    workspaceId: "workspace-api",
    architecture: {
      ...architecture,
      fastify: { entry: { file: "src/app/assembly/index.ts", export: "buildApp" } } as FastifyFixture,
      modules: { ...architecture.modules },
    },
    units: [] as NonNullable<FastifyApplication["units"]>[number][],
    roles: {},
  };
}

function collect(root: string, files: string[], application: FastifyApplication = app()): FastifyFacts & { openapiExport?: FastifyFacts; loggingBootstrap?: FastifyFacts } {
  return collectFastifyFacts({ root, files, application, settings: { root, alias: "@" } });
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("collectFastifyFacts", () => {
  it("skips declarations without implementations and recognizes an implemented overload", () => {
    const root = repository();
    const declaration = write(root, "apps/api/capture.d.mts", "export function prepareCapture(env?: object): object;\n");
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify, { type FastifyInstance } from "fastify";

      function registerHealth(app: FastifyInstance): void;
      function registerHealth(app: FastifyInstance) { app.get("/health"); }

      export function buildApp() {
        const app = Fastify();
        registerHealth(app);
        return app;
      }
    `);

    const facts = collect(root, [declaration, assembly]);

    expect(facts.errors).toEqual([]);
    expect(facts.routes.filter(({ method, reachable }) => method === "GET" && reachable))
      .toEqual([expect.objectContaining({ url: "/health", path: assembly })]);
  });

  it("reads an imported JSON schema as data without parsing it as executable source", () => {
    const root = repository();
    const data = write(root, "apps/api/src/app/assembly/response.json", '{"200":{"type":"string"}}\n');
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import response from "./response.json" with { type: "json" };

      export function buildApp() {
        const app = Fastify();
        app.get("/health", { schema: { response } });
        return app;
      }
    `);

    const facts = collect(root, [assembly, data]);

    expect(facts.errors).toEqual([]);
    expect(facts.routes).toContainEqual(expect.objectContaining({
      method: "GET", reachable: true, url: "/health", schema: expect.objectContaining({ response: { 200: { type: "string" } } }),
    }));
    expect(facts.unknown).toEqual([]);
  });

  it("tracks Fastify factory and receiver aliases while ignoring unrelated and shadowed methods", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export async function buildApp() {
        const makeServer = Fastify;
        const app = makeServer().withTypeProvider();
        const server = app;
        server.get("/health");
        server.listen({ port: 3000 });
        process.once("SIGTERM", () => cleanup());
        const unrelated = { get() {}, listen() {} };
        unrelated.get("/not-a-route");
        unrelated.listen();
        function shadow(app: { get(path: string): void }) { app.get("/shadowed"); }
      }
    `);

    const facts = collect(root, [assembly]);

    expect(facts.routes.filter(({ method }) => method === "GET")).toEqual([expect.objectContaining({ path: assembly, method: "GET", url: "/health", reachable: true,
      schema: { body: null, params: null, querystring: null, response: null } })]);
    expect(facts.routes.filter(({ method }) => method === "HEAD")).toEqual([expect.objectContaining({ path: assembly, method: "HEAD", url: "/health", reachable: true,
      schema: { body: null, params: null, querystring: null, response: null } })]);
    expect(facts.lifecycle.map(({ kind, signal }) => ({ kind, signal }))).toEqual([
      { kind: "listen", signal: undefined }, { kind: "signal", signal: "SIGTERM" },
    ]);
    expect(facts.lifecycle.every(({ reachable }) => reachable)).toBe(true);
    expect(facts.unknown).toEqual([]);
    expect(facts.errors).toEqual([]);
  });

  it("collects a direct limiter import and preserves dynamic limiter options as unknown", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import limit from "@fastify/rate-limit";
      export function buildApp() {
        const app = Fastify();
        app.register(limit, { max: 42, timeWindow: 30000, errorResponseBuilder: () => ({ statusCode: 429 }) });
        return app;
      }
    `);
    const dynamic = write(root, "apps/api/src/app/assembly/dynamic.ts", `
      import Fastify from "fastify";
      import limit from "@fastify/rate-limit";
      export function buildApp() {
        const app = Fastify();
        app.register(limit, { max: process.env.LIMIT, timeWindow: 30000 });
        return app;
      }
    `);

    const facts = collect(root, [assembly]);
    expect(facts.options.filter(({ reachable }) => reachable)).toContainEqual(expect.objectContaining({
      path: assembly, plugin: "@fastify/rate-limit", reachable: true, scope: "application",
      optionsKnown: true, options: { max: 42, timeWindow: 30000 }, optionsUnknownFields: ["errorResponseBuilder"],
    }));
    expect(facts.errors).toEqual([]);

    const dynamicApp = app();
    dynamicApp.architecture.fastify.entry.file = "src/app/assembly/dynamic.ts";
    const dynamicFacts = collect(root, [dynamic], dynamicApp);
    expect(dynamicFacts.options).toContainEqual(expect.objectContaining({
      optionsKnown: true, options: { max: { $env: "LIMIT" }, timeWindow: 30000 },
    }));
  });

  it("resolves generated injected-environment aliases for CORS and JWT", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import cors from "@fastify/cors";
      import jwt from "@fastify/jwt";
      export function buildApp(options: { environment?: NodeJS.ProcessEnv } = {}) {
        const app = Fastify();
        const environment = options.environment ?? process.env;
        const allowedOrigin = environment.CUSTOM_CORS_ORIGIN;
        if (typeof allowedOrigin !== "string" || allowedOrigin.length === 0) throw new TypeError("origin required");
        const jwtSecret = environment.CUSTOM_JWT_SECRET;
        app.register(cors, { origin: allowedOrigin, credentials: true });
        app.addHook("onRequest", async (request, reply) => {
          if (request.headers.origin !== undefined && request.headers.origin !== allowedOrigin) {
            return reply.code(403).send({ code: "CORS_ORIGIN_DENIED" });
          }
        });
        app.register(jwt, { secret: jwtSecret });
        return app;
      }
    `);
    const application = app();
    application.architecture.fastify.options = {
      cors: { origin: { env: "CUSTOM_CORS_ORIGIN" }, credentials: true, rejectInvalidOrigin: true },
      jwt: { secretEnv: "CUSTOM_JWT_SECRET" },
    };
    const facts = collect(root, [assembly], application);
    expect(facts.options).toContainEqual(expect.objectContaining({ plugin: "@fastify/cors",
      options: { origin: { $env: "CUSTOM_CORS_ORIGIN" }, credentials: true }, optionsKnown: true }));
    expect(facts.options).toContainEqual(expect.objectContaining({ plugin: "@fastify/jwt",
      options: { secret: { $env: "CUSTOM_JWT_SECRET" } }, optionsKnown: true }));
    expect(facts.corsGuards).toContainEqual(expect.objectContaining({
      path: assembly, origin: { $env: "CUSTOM_CORS_ORIGIN" }, originKnown: true, statusCode: 403, reachable: true,
    }));
    const evaluated = evaluateFixtureFastifyArchitecture({ application, facts, files: [assembly] });
    expect(evaluated.findings.map(({ ruleId }) => ruleId)).not.toContain("HTTP-019");
    expect(evaluated.unknown.flatMap(({ ruleIds }) => ruleIds)).not.toContain("HTTP-019");
  });

  it("checks Fastify request logging and declared redaction paths", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export function buildApp(options: { logger?: object; environment?: NodeJS.ProcessEnv; bodyLimit?: number } = {}) {
        const environment = options.environment ?? process.env;
        const configuredLogger = options.logger && typeof options.logger === "object" ? options.logger : {};
        const logger = {
          ...configuredLogger,
          level: environment.LOG_LEVEL ?? configuredLogger.level ?? "info",
          redact: { paths: ["req.headers.authorization", "req.headers.cookie"], censor: "[Redacted]" },
        };
        const app = Fastify({ bodyLimit: options.bodyLimit, logger, ajv: { customOptions: { removeAdditional: false } } });
        return app;
      }
    `);
    const application = app();
    application.architecture.fastify.version = 1;
    application.architecture.logging = { requests: true, redact: ["req.headers.authorization", "req.headers.cookie"] };
    const facts = collect(root, [assembly], application);
    expect(facts.logging).toContainEqual(expect.objectContaining({
      path: assembly, reachable: true, loggerKnown: true,
      logger: { redact: { paths: ["req.headers.authorization", "req.headers.cookie"], censor: "[Redacted]" } },
      loggerUnknownFields: ["logger.*", "logger.!redact", "logger.level"],
    }));
    const evaluated = evaluateFixtureFastifyArchitecture({ application, facts, files: [assembly] });
    expect(evaluated.findings.map(({ ruleId }) => ruleId)).not.toEqual(expect.arrayContaining(["HTTP-034", "HTTP-035"]));
    expect(evaluated.unknown.flatMap(({ ruleIds }) => ruleIds)).not.toEqual(expect.arrayContaining(["HTTP-034", "HTTP-035"]));
    const disabled = evaluateFixtureFastifyArchitecture({ application, files: [assembly], facts: {
      ...facts, logging: [{ ...facts.logging[0], logger: false }],
    } });
    expect(disabled.findings.map(({ ruleId }) => ruleId)).toContain("HTTP-034");
    expect(disabled.findings.map(({ ruleId }) => ruleId)).toContain("HTTP-035");
  });

  it("follows a literal awaited bootstrap import through an aliased reexport", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export async function buildServer() {
        const app = Fastify({ logger: { redact: { paths: ["req.headers.cookie"], censor: "[Redacted]" } } });
        return app;
      }
    `);
    const bridge = write(root, "apps/api/src/app/assembly/build-app.ts", `
      export { buildServer as createServer } from "./index.js";
    `);
    const bootstrap = "src/app/bootstrap/main.ts";
    const startup = write(root, `apps/api/${bootstrap}`, `
      try {
        const { createServer: start } = await import("../assembly/build-app.js");
        const app = await start({ logger: true });
        await app.close();
      } catch {}
    `);
    const application = app();
    application.architecture.fastify.version = 1;
    application.architecture.fastify.entry = { file: "src/app/assembly/index.ts", export: "buildServer" };
    application.architecture.logging = { bootstrap, requests: true, redact: ["req.headers.cookie"] };
    const files = [assembly, bridge, startup];
    const facts = collect(root, files, application);
    facts.loggingBootstrap = collectFastifyFacts({ root, files, application, bootstrap, entryOnly: true });
    const result = evaluateFixtureFastifyArchitecture({ application, facts, files });
    expect(facts.loggingBootstrap.entryObserved).toBe(true);
    for (const id of ["HTTP-034", "HTTP-035"]) {
      expect(result.findings.map(({ ruleId }) => ruleId)).not.toContain(id);
      expect(result.unknown.flatMap(({ ruleIds }) => ruleIds)).not.toContain(id);
    }
  });

  it.each([
    ["dynamic import path", `const { buildServer } = await import("../assembly/" + "index.js"); await buildServer({ logger: true });`],
    ["wrong export", `const { otherServer: buildServer } = await import("../assembly/build-app.js"); await buildServer({ logger: true });`],
    ["shadowed factory alias", `const { createServer: start } = await import("../assembly/build-app.js"); { const start = () => ({}); await start({ logger: true }); }`],
  ])("does not infer bootstrap logging through %s", (_label, body) => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export async function buildServer() { const app = Fastify({ logger: true }); return app; }
    `);
    const bridge = write(root, "apps/api/src/app/assembly/build-app.ts", `
      export { buildServer as createServer } from "./index.js";
    `);
    const bootstrap = "src/app/bootstrap/main.ts";
    const startup = write(root, `apps/api/${bootstrap}`, `try { ${body} } catch {}`);
    const application = app();
    application.architecture.fastify.version = 1;
    application.architecture.fastify.entry = { file: "src/app/assembly/index.ts", export: "buildServer" };
    application.architecture.logging = { bootstrap, requests: true, redact: ["req.headers.cookie"] };
    const files = [assembly, bridge, startup];
    const facts = collect(root, files, application);
    facts.loggingBootstrap = collectFastifyFacts({ root, files, application, bootstrap, entryOnly: true });
    expect(facts.loggingBootstrap.entryObserved).not.toBe(true);
  });

  it("keeps missing redaction evidence as an HTTP-035 finding after bootstrap import resolution", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export async function buildServer() { const app = Fastify({ logger: true }); return app; }
    `);
    const bootstrap = "src/app/bootstrap/main.ts";
    const startup = write(root, `apps/api/${bootstrap}`, `
      try { const { buildServer: start } = await import("../assembly/index.js"); await start({ logger: true }); } catch {}
    `);
    const application = app();
    application.architecture.fastify.version = 1;
    application.architecture.fastify.entry = { file: "src/app/assembly/index.ts", export: "buildServer" };
    application.architecture.logging = { bootstrap, requests: true, redact: ["req.headers.cookie"] };
    const files = [assembly, startup];
    const facts = collect(root, files, application);
    facts.loggingBootstrap = collectFastifyFacts({ root, files, application, bootstrap, entryOnly: true });
    const result = evaluateFixtureFastifyArchitecture({ application, facts, files });
    expect(facts.loggingBootstrap.entryObserved).toBe(true);
    expect(result.findings.map(({ ruleId }) => ruleId)).toContain("HTTP-035");
  });

  it("keeps a dedicated OpenAPI export's Fastify evidence outside the application route graph", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export function buildApp() {
        const app = Fastify();
        app.get("/health", () => ({}));
        return app;
      }
    `);
    const exporter = write(root, "apps/api/src/app/assembly/openapi.ts", `
      import Fastify from "fastify";
      import swagger from "@fastify/swagger";
      export function exportOpenApi(output = process.env.OPENAPI_TARGET) {
        const app = Fastify();
        app.register(swagger, getOptions(output));
        app.get("/health", () => ({}));
        return app.swagger();
      }
    `);
    const application = app();
    const entry = { file: "src/app/assembly/openapi.ts", export: "exportOpenApi" };
    application.architecture.fastify = { ...application.architecture.fastify, version: 1,
      options: { openapiExport: { artifact: "dist/openapi.json", entry } } };
    const files = [assembly, exporter];
    const facts = collect(root, files, application);
    facts.openapiExport = collectFastifyFacts({ root, files, application, entry, entryOnly: true });
    expect(facts.routes.filter(({ reachable }) => reachable).every(({ path }) => path === assembly)).toBe(true);
    expect(facts.openapiExport.options).toContainEqual(expect.objectContaining({
      path: exporter, plugin: "@fastify/swagger", reachable: true, optionsKnown: false,
    }));
    const result = evaluateFixtureFastifyArchitecture({ application, facts, files });
    expect(result.findings.map(({ ruleId }) => ruleId)).not.toContain("HTTP-032");
    expect(result.unknown.flatMap(({ ruleIds }) => ruleIds)).not.toContain("HTTP-032");
    const missing = evaluateFixtureFastifyArchitecture({ application, files, facts: { ...facts,
      openapiExport: { ...facts.openapiExport, options: [] } } });
    expect(missing.findings).toContainEqual(expect.objectContaining({ ruleId: "HTTP-032", path: exporter }));
  });

  it.each([
    ["if (enabled) app.register(helmet);", false],
    ["app.register(unmodeledPlugin);", false],
    ["if (enabled) app.get('/ready', () => ({}));", false],
    ["if (enabled) app.register(swagger);", true],
    ["if (enabled) app.register(selectPlugin());", true],
  ])("scopes unresolved Swagger registration using %s", (code, uncertain) => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import swagger from "@fastify/swagger";
      import helmet from "@fastify/helmet";
      import unmodeledPlugin from "@fastify/static";
      export function buildApp(enabled) {
        const app = Fastify();
        ${code}
        return app;
      }
    `);
    const application = app();
    application.architecture.fastify = { ...application.architecture.fastify, version: 1,
      options: { openapiExport: { artifact: "dist/openapi.json" } } };
    const facts = collect(root, [assembly], application);
    const result = evaluateFixtureFastifyArchitecture({ application, facts, files: [assembly] });
    expect(result.findings.some(({ ruleId }) => ruleId === "HTTP-032")).toBe(!uncertain);
    expect(result.unknown.some(({ ruleIds }) => ruleIds.includes("HTTP-032"))).toBe(uncertain);
  });

  it.each([
    ["true", [], []],
    ["false", ["HTTP-034", "HTTP-035"], []],
    ["Boolean(process.env.LOG_REQUESTS)", [], ["HTTP-034", "HTTP-035"]],
  ])("evaluates the logger at the declared bootstrap call with logger = %s", (logger, findings, unknown) => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export function buildApp(options = {}) {
        const app = Fastify({ logger: options.logger ? {
          redact: { paths: ["req.headers.cookie"], censor: "[Redacted]" },
          serializers: { req: (request) => ({ method: request.method }) }
        } : false });
        return app;
      }
    `);
    const bootstrap = "src/app/bootstrap/main.ts";
    const startup = write(root, `apps/api/${bootstrap}`, `
      import { buildApp as start } from "../assembly/index.js";
      const app = await start({ logger: ${logger} });
      await app.listen({ port: 3000 });
    `);
    const application = app();
    application.architecture.fastify.version = 1;
    application.architecture.logging = { bootstrap, requests: true, redact: ["req.headers.cookie"] };
    const files = [assembly, startup];
    const facts = collect(root, files, application);
    facts.loggingBootstrap = collectFastifyFacts({ root, files, application, bootstrap, entryOnly: true });
    const result = evaluateFixtureFastifyArchitecture({ application, facts, files });
    expect(facts.loggingBootstrap.entryObserved).toBe(true);
    const loggingRules = (ruleId: string) => ["HTTP-034", "HTTP-035"].includes(ruleId);
    expect(result.findings.map(({ ruleId }) => ruleId).filter(loggingRules)).toEqual(findings);
    expect(result.unknown.flatMap(({ ruleIds }) => ruleIds).filter(loggingRules)).toEqual(unknown);
  });

  it("models Fastify automatic HEAD exposure only when its constructor origin and options are known", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export async function buildApp() {
        const app = Fastify();
        app.get("/default");
        app.get("/route-off", { exposeHeadRoute: false });
        app.get("/route-on", { exposeHeadRoute: true });
        app.head("/manual-first");
        app.get("/manual-first");
        app.get("/manual-late");
        app.head("/manual-late");
        app.route({ method: ["GET", "HEAD"], url: "/array" });

        const disabled = Fastify({ exposeHeadRoutes: false });
        disabled.get("/global-off");
        disabled.get("/override-on", { exposeHeadRoute: true });

        const uncertain = Fastify(optionsFromEnvironment());
        uncertain.get("/unknown-exposure");
      }
    `);
    const plugin = write(root, "apps/api/src/app/plugins/unregistered.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const plugin: FastifyPluginAsync = async (app) => { app.get("/detached"); };
    `);

    const facts = collect(root, [assembly, plugin]);
    const byUrl = (url: string) => facts.routes.filter(({ url: value }) => value === url).map(({ method }) => method);

    expect(byUrl("/default")).toEqual(["GET", "HEAD"]);
    expect(byUrl("/route-off")).toEqual(["GET"]);
    expect(byUrl("/route-on")).toEqual(["GET", "HEAD"]);
    expect(byUrl("/manual-first")).toEqual(["HEAD", "GET"]);
    expect(byUrl("/manual-late")).toEqual(["GET", "HEAD", "HEAD"]);
    expect(byUrl("/array")).toEqual(["GET", "HEAD"]);
    expect(byUrl("/global-off")).toEqual(["GET"]);
    expect(byUrl("/override-on")).toEqual(["GET", "HEAD"]);
    expect(byUrl("/detached")).toEqual(["GET"]);
    expect(facts.unknown).toContainEqual(expect.objectContaining({ path: assembly, ruleIds: ["HTTP-001"], reachable: true }));

    const application = {
      ...app(),
      architecture: { ...app().architecture, fastify: { version: 1, registration: "explicit",
        entry: { file: "src/app/assembly/index.ts", export: "buildApp" }, routes: [] } },
    };
    const evaluated = evaluateFixtureFastifyArchitecture({ application, facts });
    expect(evaluated.findings.filter(({ ruleId, details }) => ruleId === "HTTP-007" && details.includes("HEAD /manual-first"))).toEqual([]);
    expect(evaluated.findings.filter(({ ruleId, details }) => ruleId === "HTTP-007" && details.includes("HEAD /manual-late"))).toHaveLength(1);
  });

  it("resolves static route names and schemas from a managed contract entry", () => {
    const root = repository();
    const schemas = write(root, "packages/contracts/src/schemas.ts", `
      const base = "/catalog";
      export const paths = { catalog: base, dynamic: () => process.env.ROUTE_NAME } as const;
      export const catalogSchema = { $id: "Catalog", type: "object" } as const;
    `);
    const entry = write(root, "packages/contracts/src/index.ts", 'export { paths, catalogSchema } from "./schemas.js";');
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { paths, catalogSchema } from "@shop/contracts";
      export async function buildApp() {
        const app = Fastify();
        const endpoints = paths;
        app.addSchema(catalogSchema);
        await app.register(async (instance) => { instance.get(endpoints.catalog); }, {
          ...(process.env.CATALOG_ORIGIN ? { origin: process.env.CATALOG_ORIGIN } : {}),
        });
        app.get(\`\${endpoints.catalog}/:id\`, {});
        app.get(endpoints.dynamic(), {});
      }
    `);
    const graph = { edges: [{ path: assembly, specifier: "@shop/contracts", host: "node", status: "resolved",
      toWorkspaceId: "contracts", sourceTarget: entry }] };
    const facts = collectFastifyFacts({ root, files: [assembly, entry, schemas], application: app(), graph });

    expect(facts.routes.filter(({ method }) => method === "GET").map(({ url }) => url)).toEqual(["/catalog", "/catalog/:id"]);
    expect(facts.unknown).toEqual([expect.objectContaining({ path: assembly, ruleIds: ["HTTP-001", "HTTP-012"] })]);
    expect(facts.errors).toEqual([]);
  });

  it("expands imported nested plugins, composes prefixes, and resolves imported schemas and addSchema refs", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { ordersPlugin } from "../plugins/orders.js";
      export async function buildApp() {
        const app = Fastify();
        app.addSchema({ $id: "Common", type: "object", properties: { id: { type: "string" } } } as const);
        app.register(ordersPlugin, { prefix: "/api" });
      }
    `);
    const group = write(root, "apps/api/src/app/plugins/orders.ts", `
      import type { FastifyPluginAsync } from "fastify";
      import itemPlugin from "../../modules/orders/presentation/items.js";
      export const ordersPlugin: FastifyPluginAsync = async (instance) => {
        instance.addHook("onRequest", async () => {});
        instance.decorate("orders", {});
        instance.register(itemPlugin, { prefix: "/v1" });
      };
    `);
    const schemas = write(root, "apps/api/src/modules/orders/presentation/schemas.ts", `
      export const bodySchema = { type: "object", properties: { name: { type: "string" } }, required: ["name"] } as const;
    `);
    const items = write(root, "apps/api/src/modules/orders/presentation/items.ts", `
      import type { FastifyInstance } from "fastify";
      import { bodySchema } from "./schemas.js";
      export default async function items(app: FastifyInstance) {
        app.route({ method: ["GET", "HEAD"], url: "/items/:id", schema: {
          body: bodySchema,
          params: { $ref: "Common#" },
          querystring: { type: "object", properties: { page: { type: "integer" } } },
          response: { "200": { $ref: "Common#" }, "4xx": { type: "object" } },
        } });
      }
    `);

    const facts = collect(root, [assembly, group, schemas, items]);

    expect(facts.routes).toHaveLength(2);
    expect(facts.routes.map(({ method, url, reachable }) => ({ method, url, reachable }))).toEqual([
      { method: "GET", url: "/api/v1/items/:id", reachable: true },
      { method: "HEAD", url: "/api/v1/items/:id", reachable: true },
    ]);
    expect(facts.routes[0].schema).toEqual({
      body: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      params: { $id: "Common", type: "object", properties: { id: { type: "string" } } },
      querystring: { type: "object", properties: { page: { type: "integer" } } },
      response: { "200": { $id: "Common", type: "object", properties: { id: { type: "string" } } }, "4xx": { type: "object" } },
    });
    expect(facts.registrations).toEqual([
      expect.objectContaining({ path: assembly, target: group, prefix: "/api", scope: "application", reachable: true }),
      expect.objectContaining({ path: group, target: items, prefix: "/v1", scope: `${group}#ordersPlugin`, reachable: true }),
    ]);
    expect(facts.unknown).toEqual([]);
    expect(facts.errors).toEqual([]);
  });

  it("unrolls finite literal route loops and resolves imported route paths", () => {
    const root = repository();
    const paths = write(root, "packages/contracts/src/paths.ts", `
      export const paths = { first: "/first", second: "/second" } as const;
    `);
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import type { FastifyInstance } from "fastify";
      import { paths } from "@shop/contracts";
      function registerPreflight(app: FastifyInstance, url: string) {
        app.options(url);
      }
      export async function buildApp() {
        const app = Fastify();
        for (const [route, suffix] of [[paths.first, "/:id"], [paths.second, "/:id"]] as const) {
          app.get(\`\${route}\${suffix}\`);
          registerPreflight(app, \`\${route}\${suffix}\`);
        }
      }
    `);
    const graph = { edges: [{ path: assembly, specifier: "@shop/contracts", host: "node", status: "resolved",
      toWorkspaceId: "contracts", sourceTarget: paths }] };

    const facts = collectFastifyFacts({ root, files: [assembly, paths], application: app(), graph });

    expect(facts.routes.filter(({ method }) => method === "GET").map(({ method, url, reachable }) => ({ method, url, reachable }))).toEqual([
      { method: "GET", url: "/first/:id", reachable: true },
      { method: "GET", url: "/second/:id", reachable: true },
    ]);
    expect(facts.routes.filter(({ method, reachable }) => method === "OPTIONS" && reachable).map(({ url }) => url))
      .toEqual(["/first/:id", "/second/:id"]);
    expect(facts.unknown).toEqual([]);
    expect(facts.errors).toEqual([]);
  });

  it("retains unknown coverage when a route loop is not a statically finite array", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export async function buildApp() {
        const app = Fastify();
        for (const route of getRoutes()) app.get(route);
      }
    `);

    const facts = collect(root, [assembly]);

    expect(facts.unknown).toContainEqual(expect.objectContaining({ path: assembly, ruleIds: ["HTTP-007", "HTTP-008"], reachable: true }));
  });

  it("evaluates simple pure schema builder calls without executing application code", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      const objectSchema = (id, properties, required) => ({
        $id: ` + "`https://example.test/${id}.json`" + `, type: "object", properties, required, additionalProperties: false,
      });
      const responseSchema = objectSchema("health", { ok: { type: "boolean" } }, ["ok"]);
      export async function buildApp() {
        const app = Fastify();
        app.get("/health", { schema: { response: { 200: responseSchema } } });
      }
    `);

    const facts = collect(root, [assembly]);

    expect(facts.routes[0].schema.response).toEqual({
      200: { $id: "https://example.test/health.json", type: "object", properties: { ok: { type: "boolean" } },
        required: ["ok"], additionalProperties: false },
    });
    expect(facts.unknown).toEqual([]);
    expect(facts.errors).toEqual([]);
  });

  it("resolves an imported schema built by a simple pure helper", () => {
    const root = repository();
    const data = write(root, "packages/contracts/src/languages.json", '{"en":{},"pl":{},"alias":{}}');
    const schemas = write(root, "packages/contracts/src/schemas.ts", `
      import languageData from "./languages.json" with { type: "json" };
      const aliases = Object.freeze({ alias: "en" });
      const languages = Object.freeze(Object.keys(languageData).map(id => Object.freeze({ id, ...languageData[id] })))
        .filter(language => !Object.hasOwn(aliases, language.id));
      const objectSchema = (id, properties, required) => ({
        $id: ` + "`https://example.test/${id}.json`" + `, type: "object", properties, required, additionalProperties: false,
      });
      export const healthSchema = objectSchema("health", {
        ok: { type: "boolean" }, language: { type: "string", enum: languages.map(language => language.id) },
        limit: { type: "integer", maximum: Number.MAX_SAFE_INTEGER },
      }, ["ok"]);
    `);
    const entry = write(root, "packages/contracts/src/index.ts", `export { healthSchema } from "./schemas.js";`);
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { healthSchema } from "@shop/contracts";
      export async function buildApp() {
        const app = Fastify();
        app.get("/health", { schema: { response: { 200: healthSchema } } });
      }
    `);
    const graph = { edges: [{ path: assembly, specifier: "@shop/contracts", host: "node", status: "resolved",
      toWorkspaceId: "contracts", sourceTarget: entry }] };

    const facts = collectFastifyFacts({ root, files: [assembly, entry, schemas], application: app(), graph, includeInputs: true });

    expect(facts.routes[0].schema.response).toEqual({
      200: { $id: "https://example.test/health.json", type: "object", properties: {
        ok: { type: "boolean" }, language: { type: "string", enum: ["en", "pl"] },
        limit: { type: "integer", maximum: Number.MAX_SAFE_INTEGER },
      },
        required: ["ok"], additionalProperties: false },
    });
    expect(facts.unknown).toEqual([]);
    expect(facts.errors).toEqual([]);
    expect(facts.inputs).toContainEqual({ path: data, fingerprint: expect.stringMatching(/^sha256:[a-f0-9]{64}$/) });
  });

  it("keeps registrations after a dynamic early return conditional", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export function buildApp() {
        const app = Fastify();
        app.get("/always");
        if (process.env.USE_FALLBACK) {
          app.get("/fallback");
          return app;
        }
        app.get("/regular");
        return app;
      }
    `);
    const facts = collect(root, [assembly]);

    expect(facts.routes.filter(({ method }) => method === "GET").map(({ url, reachable }) => [url, reachable]))
      .toEqual([["/always", true], ["/fallback", false], ["/regular", false]]);
    expect(facts.unknown).toContainEqual(expect.objectContaining({ reason: expect.stringContaining("early exit"), reachable: true }));
  });

  it("propagates static arguments into imported Fastify helpers", () => {
    const root = repository();
    const helper = write(root, "apps/api/src/modules/public-http.ts", `
      import type { FastifyInstance } from "fastify";
      export function registerOptions(app: FastifyInstance, path: string): void {
        app.options(path);
      }
    `);
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { registerOptions } from "../../modules/public-http.js";
      const path = "/health";
      export async function buildApp() {
        const app = Fastify();
        registerOptions(app, path);
      }
    `);

    const facts = collect(root, [assembly, helper]);

    expect(facts.routes).toContainEqual(expect.objectContaining({ path: helper, method: "OPTIONS", url: "/health", reachable: true }));
    expect(facts.unknown).toEqual([]);
    expect(facts.errors).toEqual([]);
  });

  it("resolves a named plugin across distinct star-export barrels", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { ordersPlugin } from "../plugins/index.js";
      export async function buildApp() { const app = Fastify(); app.register(ordersPlugin); }
    `);
    const barrel = write(root, "apps/api/src/app/plugins/index.ts", `
      export * from "../../modules/orders/presentation/index.js";
      export * from "./utilities.js";
    `);
    const plugin = write(root, "apps/api/src/modules/orders/presentation/index.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const ordersPlugin: FastifyPluginAsync = async (instance) => { instance.get("/orders"); };
    `);
    const utilities = write(root, "apps/api/src/app/plugins/utilities.ts", `export const helper = () => {};`);

    const facts = collect(root, [assembly, barrel, plugin, utilities]);

    expect(facts.routes).toContainEqual(expect.objectContaining({ path: plugin, url: "/orders", reachable: true }));
    expect(facts.registrations).toContainEqual(expect.objectContaining({ path: assembly, target: barrel, implementationTarget: plugin, reachable: true }));
    expect(facts.unknown).toEqual([]);
  });

  it("preserves a registered facade target while expanding its re-exported implementation", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import orders from "../../modules/orders/index.js";
      export async function buildApp() { const app = Fastify(); app.register(orders); }
    `);
    const facade = write(root, "apps/api/src/modules/orders/index.ts", `export { default } from "./composition/fastify-plugin.js";`);
    const implementation = write(root, "apps/api/src/modules/orders/composition/fastify-plugin.ts", `
      import type { FastifyPluginAsync } from "fastify";
      const plugin: FastifyPluginAsync = async (app) => { app.get("/orders"); };
      export default plugin;
    `);

    const facts = collect(root, [assembly, facade, implementation]);

    expect(facts.registrations).toContainEqual(expect.objectContaining({
      target: facade,
      implementationTarget: implementation,
      reachable: true,
    }));
    expect(facts.routes).toContainEqual(expect.objectContaining({ path: implementation, url: "/orders", reachable: true }));
    expect(facts.unknown).toEqual([]);
  });

  it("reports unresolved Fastify helper-factory receivers without inventing registration edges", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { orders } from "../../modules/orders/index.js";
      function make() { return Fastify(); }
      export async function buildApp() { const app = make(); app.register(orders); }
    `);
    const plugin = write(root, "apps/api/src/modules/orders/index.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const orders: FastifyPluginAsync = async (app) => { app.get("/orders"); };
    `);

    const facts = collect(root, [assembly, plugin]);

    expect(facts.registrations.filter(({ reachable }) => reachable)).toEqual([]);
    expect(facts.routes.filter(({ reachable }) => reachable)).toEqual([]);
    expect(facts.unknown).toContainEqual(expect.objectContaining({
      path: assembly,
      ruleIds: ["HTTP-007", "HTTP-008"],
      reachable: true,
    }));

  });

  it("marks a Fastify instance from literal dynamic import as unsupported graph provenance", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import { orders } from "../../modules/orders/index.js";
      export async function buildApp() {
        const fastifyModule = await import("fastify");
        const app = fastifyModule.default();
        app.register(orders);
      }
    `);
    const plugin = write(root, "apps/api/src/modules/orders/index.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const orders: FastifyPluginAsync = async (app) => { app.get("/orders"); };
    `);

    const facts = collect(root, [assembly, plugin]);

    expect(facts.registrations.filter(({ reachable }) => reachable)).toEqual([]);
    expect(facts.routes.filter(({ reachable }) => reachable)).toEqual([]);
    expect(facts.unknown).toContainEqual(expect.objectContaining({
      path: assembly,
      ruleIds: ["HTTP-007", "HTTP-008"],
      reachable: true,
    }));

    const application = {
      ...app(),
      units: [{ id: "orders", path: "apps/api/src/modules/orders", owner: { kind: "business-unit" as const, applicationId: "api", unitId: "orders", workspaceId: "workspace-api" } }],
      architecture: {
        ...app().architecture,
        modules: { orders: { portsAndAdapters: false } },
        fastify: { version: 1, registration: "explicit", entry: { file: "src/app/assembly/index.ts", export: "buildApp" },
          modules: { orders: "src/modules/orders/register-http.ts" }, autoloadEntries: [], routes: [] },
      },
      roles: { domain: "domain", application: "application", infrastructure: "infrastructure", composition: "composition", presentation: "presentation" },
    };
    const evaluation = evaluateFixtureFastifyArchitecture({ application, facts });
    expect(evaluation.findings.filter(({ ruleId }) => ruleId === "HTTP-008")).toEqual([]);
    expect(evaluation.unknown.some(({ ruleIds }) => ruleIds.includes("HTTP-008"))).toBe(true);
  });

  it("keeps a known plugin registration when its prefix is dynamic and leaves URLs unresolved", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { orders } from "../../modules/orders/index.js";
      export async function buildApp() {
        const app = Fastify();
        app.register(orders, { prefix: process.env.API_PREFIX });
      }
    `);
    const plugin = write(root, "apps/api/src/modules/orders/index.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const orders: FastifyPluginAsync = async (app) => { app.get("/orders"); };
    `);

    const facts = collect(root, [assembly, plugin]);

    expect(facts.registrations).toContainEqual(expect.objectContaining({
      target: plugin,
      prefix: null,
      prefixKnown: false,
      reachable: true,
    }));
    expect(facts.unknown).toContainEqual(expect.objectContaining({ path: assembly, ruleIds: ["HTTP-007"], reachable: true }));
    expect(facts.unknown.some(({ ruleIds, reachable }) => reachable && ruleIds.includes("HTTP-008"))).toBe(false);
    expect(facts.routes.filter(({ reachable }) => reachable)).toEqual([]);
  });

  it("marks conditional routes unreachable and reports duplicate-route coverage as unknown", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export async function buildApp() {
        const app = Fastify();
        if (process.env.MODE) app.get("/same");
        else app.get("/same");
      }
    `);

    const facts = collect(root, [assembly]);

    expect(facts.routes.filter(({ method }) => method === "GET").map(({ url, reachable }) => ({ url, reachable }))).toEqual([
      { url: "/same", reachable: false },
      { url: "/same", reachable: false },
    ]);
    expect(facts.unknown).toContainEqual(expect.objectContaining({ path: assembly, ruleIds: ["HTTP-007", "HTTP-008"], reachable: true }));
  });

  it("does not let unrelated dynamic control flow suppress registration findings", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { orders } from "../../modules/orders/index.js";
      export async function buildApp() {
        const app = Fastify();
        if (process.env.LOGGING) console.log("enabled");
        app.register(orders);
      }
    `);
    const plugin = write(root, "apps/api/src/modules/orders/index.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const orders: FastifyPluginAsync = async (app) => { app.get("/orders"); };
    `);

    const facts = collect(root, [assembly, plugin]);

    expect(facts.registrations).toContainEqual(expect.objectContaining({ target: plugin, reachable: true }));
    expect(facts.unknown.filter(({ reachable, ruleIds }) => reachable && ruleIds.some((id) => ["HTTP-007", "HTTP-008"].includes(id)))).toEqual([]);
  });

  it("does not treat an uncalled local helper as a reachable route", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export async function buildApp() {
        const app = Fastify();
        const unused = () => app.get("/ghost");
        app.get("/health");
        return app;
      }
    `);

    const facts = collect(root, [assembly]);

    expect(facts.routes).toContainEqual(expect.objectContaining({ url: "/health", reachable: true }));
    expect(facts.routes).toContainEqual(expect.objectContaining({ url: "/ghost", reachable: false }));
  });

  it("reports ambiguous named exports across star barrels without choosing a plugin", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { plugin } from "../plugins/index.js";
      export async function buildApp() { const app = Fastify(); app.register(plugin); }
    `);
    const barrel = write(root, "apps/api/src/app/plugins/index.ts", `
      export * from "./first.js";
      export * from "./second.js";
    `);
    const first = write(root, "apps/api/src/app/plugins/first.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const plugin: FastifyPluginAsync = async (instance) => { instance.get("/first"); };
    `);
    const second = write(root, "apps/api/src/app/plugins/second.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const plugin: FastifyPluginAsync = async (instance) => { instance.get("/second"); };
    `);

    const facts = collect(root, [assembly, barrel, first, second]);

    expect(facts.routes.filter(({ reachable }) => reachable)).toEqual([]);
    expect(facts.registrations.filter(({ reachable }) => reachable)).toEqual([]);
    expect(facts.unknown).toContainEqual(expect.objectContaining({ path: assembly, ruleIds: ["HTTP-007", "HTTP-008"], reachable: true }));
  });

  it("reports dynamic routes and registrations, and retains unregistered typed plugin routes as local unreachable facts", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { plugin } from "../plugins/unregistered.js";
      export async function buildApp() {
        const app = Fastify();
        app.register(plugin(), { prefix: dynamicPrefix });
      }
    `);
    const plugin = write(root, "apps/api/src/app/plugins/unregistered.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const plugin: FastifyPluginAsync = async (instance) => {
        instance.get("/local");
        instance.route({ method: "POST", url: makeUrl(), schema: { body: { type: "object" } } });
      };
    `);

    const facts = collect(root, [assembly, plugin]);

    expect(facts.routes).toEqual([expect.objectContaining({ path: plugin, method: "GET", url: "/local", reachable: false })]);
    expect(facts.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: assembly, ruleIds: ["HTTP-007", "HTTP-008"], reachable: true }),
      expect.objectContaining({ path: plugin, ruleIds: ["HTTP-001", "HTTP-012"], reachable: false }),
    ]));
    expect(facts.registrations).toEqual([]);
  });

  it("keeps repeated static registrations visible so duplicate route evaluation can count both edges", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { plugin } from "../plugins/routes.js";
      export async function buildApp() {
        const app = Fastify();
        app.register(plugin, { prefix: "/v1" });
        app.register(plugin, { prefix: "/v1" });
      }
    `);
    const plugin = write(root, "apps/api/src/app/plugins/routes.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const plugin: FastifyPluginAsync = async (app) => { app.get("/health"); };
    `);

    const facts = collect(root, [assembly, plugin]);

    expect(facts.routes.filter(({ method }) => method === "GET").map(({ url, reachable }) => ({ url, reachable }))).toEqual([
      { url: "/v1/health", reachable: true }, { url: "/v1/health", reachable: true },
    ]);
    expect(facts.registrations).toHaveLength(2);
    expect(facts.unknown).toEqual([]);
  });

  it("reports a cycle in the static Fastify plugin registration tree", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { first } from "../plugins/first.js";
      export async function buildApp() { const app = Fastify(); app.register(first); }
    `);
    const first = write(root, "apps/api/src/app/plugins/first.ts", `
      import type { FastifyPluginAsync } from "fastify";
      import { second } from "./second.js";
      export const first: FastifyPluginAsync = async (app) => { app.register(second); };
    `);
    const second = write(root, "apps/api/src/app/plugins/second.ts", `
      import type { FastifyPluginAsync } from "fastify";
      import { first } from "./first.js";
      export const second: FastifyPluginAsync = async (app) => { app.register(first); };
    `);

    const facts = collect(root, [assembly, first, second]);

    expect(facts.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: first, ruleIds: ["HTTP-007", "HTTP-008"], reachable: true }),
    ]));
  });

  it("reports parser failures without aborting collection", () => {
    const root = repository();
    const broken = write(root, "apps/api/src/app/assembly/index.ts", `import Fastify from "fastify"; export async function buildApp() { const app=Fastify(); app.get("/broken"`);

    const facts = collect(root, [broken]);

    expect(facts.errors).toEqual(expect.arrayContaining([expect.objectContaining({ path: broken, line: expect.any(Number), message: expect.any(String) })]));
  });

  it("does not treat sibling assembly files as reachable app roots", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      export async function buildApp() {}
    `);
    const sibling = write(root, "apps/api/src/app/assembly/legacy.ts", `
      import Fastify from "fastify";
      import { plugin } from "../plugins/routes.js";
      const app = Fastify();
      app.register(plugin, { prefix: "/legacy" });
    `);
    const plugin = write(root, "apps/api/src/app/plugins/routes.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const plugin: FastifyPluginAsync = async (app) => { app.get("/health"); };
    `);
    const deadPlugin = write(root, "apps/api/src/app/plugins/dead.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const dead: FastifyPluginAsync = async (instance) => { instance.register(dynamicPlugin); };
    `);

    const facts = collect(root, [assembly, sibling, plugin, deadPlugin]);

    expect(facts.routes.filter(({ method }) => method === "GET").map(({ url, reachable }) => ({ url, reachable }))).toEqual([
      { url: "/legacy/health", reachable: false }, { url: "/health", reachable: false },
    ]);
    expect(facts.registrations).toEqual([expect.objectContaining({ path: sibling, target: plugin, reachable: false })]);
    expect(facts.unknown).toEqual([expect.objectContaining({ path: deadPlugin, ruleIds: ["HTTP-007", "HTTP-008"], reachable: false })]);
  });

  it("does not recognize a shadowed require as the Fastify factory", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      export async function buildApp(require: (name: string) => unknown) {
        const fake = require("fastify");
        const app = fake();
        app.get("/not-fastify");
      }
    `);

    const facts = collect(root, [assembly]);

    expect(facts.routes).toEqual([]);
    expect(facts.unknown).toEqual([]);
  });

  it("reports incomplete entry coverage and keeps local factory routes unreachable", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      export async function buildApp() { const app = Fastify(); app.get("/local"); }
    `);
    const application = { ...app(), architecture: { ...app().architecture, fastify: {} } };

    const facts = collect(root, [assembly], application);

    expect(facts.routes.filter(({ method }) => method === "GET")).toEqual([expect.objectContaining({ url: "/local", reachable: false })]);
    expect(facts.unknown).toEqual([]);
  });

  it("recognizes the generated autoload module and health blocks only from reachable app registration", () => {
    const root = repository();
    const application = app();
    application.roles = { presentation: "presentation", composition: "composition", application: "application", infrastructure: "infrastructure" };
    application.architecture.directories = { ...application.architecture.directories,
      source: "src", units: "src/modules", plugins: "src/app/plugins" };
    application.units = [{ id: "orders", path: "apps/api/src/modules/orders", owner: { kind: "business-unit" as const, applicationId: "api", unitId: "orders", workspaceId: "workspace-api" } }];
    application.architecture.modules = { orders: { portsAndAdapters: false } };
    application.architecture.fastify = {
      version: 1,
      registration: "autoload",
      entry: { file: "src/app/assembly/index.ts", export: "buildApp" },
      modules: { orders: "src/modules/orders/register-http.ts" },
      autoloadEntries: ["src/app/plugins/health.ts", "src/modules/*/register-http.ts"],
      routes: [],
    };
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import autoload from "@fastify/autoload";
      import path from "node:path";
      import { fileURLToPath } from "node:url";
      const assemblyDirectory = path.dirname(fileURLToPath(import.meta.url));
      export async function buildApp() {
        const app = Fastify();
        await app.register(autoload, {
          dir: path.resolve(assemblyDirectory, "../plugins"),
          dirNameRoutePrefix: false,
          scriptPattern: /\\.(?:[cm]?[jt]s)$/,
          indexPattern: /^health\\.(?:[cm]?[jt]s)$/,
          maxDepth: 0,
          matchFilter: (filePath) => /^\\/health\\.(?:[cm]?[jt]s)$/.test(filePath),
        });
        await app.register(autoload, {
          dir: path.resolve(assemblyDirectory, "../../modules"),
          dirNameRoutePrefix: false,
          scriptPattern: /\\.(?:[cm]?[jt]s)$/,
          indexPattern: /^register-http\\.(?:[cm]?[jt]s)$/,
          maxDepth: 1,
          matchFilter: (filePath) => /^\\/[^/]+\\/register-http\\.(?:[cm]?[jt]s)$/.test(filePath),
        });
        return app;
      }
    `);
    const health = write(root, "apps/api/src/app/plugins/health.ts", `export default async function healthPlugin() {}`);
    const registration = write(root, "apps/api/src/modules/orders/register-http.ts", `export { default } from "./composition/fastify-plugin.ts";`);
    const plugin = write(root, "apps/api/src/modules/orders/composition/fastify-plugin.ts", `
      import type { FastifyInstance } from "fastify";
      export default async function ordersRoutes(app: FastifyInstance) { app.get("/orders"); }
    `);
    const files = [assembly, health, registration, plugin];
    const facts = collect(root, files, application);
    expect(facts.registrations.filter(({ reachable }) => reachable).map(({ target }) => target)).toEqual([
      "apps/api/src/app/plugins/health.ts",
      "apps/api/src/modules/orders/register-http.ts",
    ]);
    expect(facts.routes).toContainEqual(expect.objectContaining({ path: plugin, url: "/orders", reachable: true }));
    const evaluated = evaluateFixtureFastifyArchitecture({ application, facts, files });
    expect(evaluated.findings.map(({ ruleId }) => ruleId)).not.toContain("HTTP-008");
    expect(evaluated.unknown.flatMap(({ ruleIds }) => ruleIds ?? [])).not.toContain("HTTP-008");

    const noRegistration = write(root, "apps/api/src/app/assembly/unused.ts", `
      import Fastify from "fastify";
      export async function buildApp() { return Fastify(); }
    `);
    const disconnectedApplication = {
      ...application,
      architecture: { ...application.architecture, fastify: { ...application.architecture.fastify,
        entry: { file: "src/app/assembly/unused.ts", export: "buildApp" } } },
    };
    const disconnectedFiles = [...files, noRegistration];
    const noCall = collect(root, disconnectedFiles, disconnectedApplication);
    expect(noCall.registrations.some(({ target, reachable }) => target === "apps/api/src/modules/orders/register-http.ts" && reachable)).toBe(false);
    expect(evaluateFixtureFastifyArchitecture({ application: disconnectedApplication, facts: noCall, files: disconnectedFiles }).findings)
      .toContainEqual(expect.objectContaining({ ruleId: "HTTP-008", path: registration }));

    const authoredAssembly = fs.readFileSync(path.join(root, assembly), "utf8");
    application.units.push({ id: "billing", path: "apps/api/src/modules/billing", owner: { kind: "business-unit" as const, applicationId: "api", unitId: "billing", workspaceId: "workspace-api" } });
    application.architecture.modules.billing = { portsAndAdapters: false };
    const unselected = write(root, "apps/api/src/modules/billing/register-http.ts", "export default async function registerBilling() {}");
    const discovered = [...files, unselected];
    expect(collect(root, discovered, application).registrations).toContainEqual(expect.objectContaining({ target: unselected, reachable: true }));
    write(root, assembly, authoredAssembly.replace("[^/]+", "(?:orders|stock-items)"));
    const selected = collect(root, discovered, application);
    expect(selected.registrations).toContainEqual(expect.objectContaining({ target: registration, reachable: true }));
    expect(selected.registrations.some(({ target }) => target === unselected)).toBe(false);
    expect(selected.unknown).toEqual([]);

    write(root, assembly, authoredAssembly.replace("maxDepth: 1", "maxDepth: Number(process.env.DISCOVERY_DEPTH)"));
    const unresolved = collect(root, files, application);
    expect(unresolved.unknown).toContainEqual(expect.objectContaining({ reachable: true, ruleIds: expect.arrayContaining(["HTTP-008", "HTTP-011"]) }));
    expect(unresolved.registrations.some(({ target, reachable }) => target === registration && reachable)).toBe(false);
  });

  it("recognizes SIGINT and SIGTERM handler registration without proving cleanup behavior", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      export async function buildApp() {
        process.once("SIGINT", () => cleanup());
        process.on("SIGTERM", handleShutdown);
      }
    `);

    const facts = collect(root, [assembly]);

    expect(facts.lifecycle.filter(({ kind }) => kind === "signal").map(({ signal }) => signal)).toEqual(["SIGINT", "SIGTERM"]);
    expect(facts.lifecycle.filter(({ kind }) => kind === "signal").every(({ reachable }) => reachable)).toBe(true);
  });

  it("attributes module routes to their business unit owner", () => {
    const root = repository();
    const assembly = write(root, "apps/api/src/app/assembly/index.ts", `
      import Fastify from "fastify";
      import { plugin } from "../../modules/orders/presentation/index.js";
      export async function buildApp() { const app = Fastify(); app.register(plugin); }
    `);
    const plugin = write(root, "apps/api/src/modules/orders/presentation/index.ts", `
      import type { FastifyPluginAsync } from "fastify";
      export const plugin: FastifyPluginAsync = async (app) => { app.get("/orders"); };
    `);
    const owner = { kind: "business-unit" as const, applicationId: "api", unitId: "orders", workspaceId: "workspace-api" };
    const application = {
      ...app(),
      units: [{ id: "orders", path: "apps/api/src/modules/orders", owner }],
      architecture: { ...app().architecture, modules: { orders: { portsAndAdapters: false } } },
      roles: { domain: "domain", application: "application", infrastructure: "infrastructure", composition: "composition", presentation: "presentation" },
    };

    const facts = collect(root, [assembly, plugin], application);

    expect(facts.routes.filter(({ method }) => method === "GET")).toEqual([expect.objectContaining({ path: plugin, owner })]);
  });
});
