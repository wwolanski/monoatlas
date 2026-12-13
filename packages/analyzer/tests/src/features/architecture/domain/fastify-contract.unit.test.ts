import { describe, expect, it } from "vitest";

import { evaluateFastifyArchitecture, fastifyRuleApplications, fastifyRuleIds } from "#src/features/architecture/domain/fastify-contract.js";
import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";

const platform = { kind: "application", applicationId: "api", workspaceId: "api" } as const;
const commerce = { ...platform, kind: "business-unit", unitId: "orders" } as const;
const finance = { ...platform, kind: "business-unit", unitId: "billing" } as const;
const root = "services/api";
const source = `${root}/src`;
const unitPath = (id: string) => `${source}/modules/${id}`;
const moduleEntry = (id: string) => `src/modules/${id}/index.ts`;

type Application = Parameters<typeof fastifyRuleApplications>[0];
function application(fastify: Record<string, unknown> | null = {}) {
  const architecture = createServerArchitecture({ units: ["orders", "billing"], portsAndAdapters: false });
  const app = {
    id: "api",
    owner: platform,
    root,
    paths: { source },
    units: [
      { id: "orders", owner: commerce, path: unitPath("orders") },
      { id: "billing", owner: finance, path: unitPath("billing") },
    ],
    roles: architecture.layers,
    architecture: {
      ...architecture,
      fastify: fastify === null ? undefined : {
        version: 1 as const,
        entry: { file: "src/app/assembly/index.ts", export: "buildApp" },
        registration: "explicit" as const,
        modules: {} as Record<string, string>,
        autoloadEntries: [],
        routes: [] as ReturnType<typeof routeContract>[],
        ...fastify,
      },
    },
  };
  // Individual cases exercise deliberately partial contracts before configuration validation.
  return app as typeof app & Application;
}

function routeContract(overrides = {}) {
  return {
    file: "src/modules/orders/presentation/routes.ts",
    kind: "business" as const,
    method: "GET" as const,
    url: "/orders",
    body: false,
    query: false,
    success: [],
    errors: [],
    ...overrides,
  };
}

function routeFact(overrides = {}) {
  return {
    path: `${unitPath("orders")}/presentation/routes.ts`,
    line: 4,
    column: 3,
    method: "GET",
    url: "/orders",
    schema: { body: null, params: null, querystring: null, response: null },
    reachable: true,
    ...overrides,
  };
}

type FastifyResult = ReturnType<typeof evaluateFastifyArchitecture>;
const evaluate = (app: ReturnType<typeof application>, facts: Record<string, unknown>, options: Record<string, unknown> = {}): FastifyResult =>
  evaluateFastifyArchitecture({ application: app, facts, ...options });
const ids = (result: FastifyResult) => result.findings.map(({ ruleId }) => ruleId);

describe("Fastify architecture contract", () => {
  it("checks an ALL registration as one policy and detects a competing verb", () => {
    const policy = routeContract({ method: "ALL", success: [{ status: 204, contentType: null }] });
    const app = application({ routes: [policy], routeCoverage: { paths: ["src"] } });
    const all = routeFact({ method: "ALL", schema: { response: { 204: { type: "null" } } } });
    const idsFor = (routes: object[]) => ids(evaluate(app, { routes, entryObserved: true }));

    expect(idsFor([all])).toEqual([]);
    expect(idsFor([routeFact({ method: "QUERY" }), all])).toEqual(["HTTP-012", "HTTP-007"]);
    expect(idsFor([{ ...all, schema: { response: { 204: { type: "object" } } } }])).toEqual(["HTTP-005"]);
  });

  it("observes concrete HTTP use when the application has no explicit Fastify contract", () => {
    expect(fastifyRuleApplications(application(null)).map(({ ruleId }) => ruleId)).toEqual(["HTTP-009"]);
    expect(evaluate(application(null), {
      routes: [routeFact({ reachable: false })],
      lifecycle: [{ path: `${source}/app/assembly/index.ts`, kind: "listen" }],
    }).findings.map(({ ruleId }) => ruleId)).toEqual(["HTTP-009"]);
  });

  it("exports the fixed Fastify rule family and assigns route applications to the owning module", () => {
    const declared = routeContract({
      method: "POST", url: "/orders/:id", body: true, query: true,
      success: [{ status: 200, contentType: "application/json" }],
      errors: [{ status: 400, contentType: "application/json" }],
    });
    const app = application({ routes: [declared, routeContract({
      file: "src/modules/billing/presentation/routes.ts", method: "GET", url: "/billing", body: false, query: false,
    })] });
    const applications = fastifyRuleApplications(app);

    expect(fastifyRuleIds).toHaveLength(38);
    for (const ruleId of ["HTTP-002", "HTTP-003", "HTTP-004", "HTTP-005", "HTTP-006"]) {
      const entry = applications.find((candidate) => candidate.ruleId === ruleId);
      expect(entry).toMatchObject({
        paths: [`${unitPath("orders")}/presentation/routes.ts`],
        repositoryOwner: commerce,
        repositoryScope: { kind: "business-unit", applicationId: "api", unitId: "orders" },
        parameters: { activation: "declared-route", routes: [declared] },
      });
    }
    expect(applications.some((candidate) => candidate.ruleId === "HTTP-003" && candidate.repositoryOwner === finance)).toBe(false);
    const optionApplications = fastifyRuleApplications(application({ options: { rateLimit: { max: 42, timeWindowMs: 30000 } } }));
    expect(optionApplications.filter(({ ruleId }) => ["HTTP-013", "HTTP-014", "HTTP-015"].includes(ruleId))).toEqual([
      expect.objectContaining({ ruleId: "HTTP-013", paths: [`${root}/src/app/assembly/index.ts`], parameters: { activation: "rate-limit" } }),
      expect.objectContaining({ ruleId: "HTTP-014", parameters: { activation: "rate-limit", max: 42 } }),
      expect.objectContaining({ ruleId: "HTTP-015", parameters: { activation: "rate-limit", timeWindowMs: 30000 } }),
    ]);
    expect(applications).toContainEqual(expect.objectContaining({
      ruleId: "HTTP-001", paths: [`${source}/modules/billing`], repositoryOwner: finance,
    }));
    expect(applications).toContainEqual(expect.objectContaining({
      ruleId: "HTTP-001", paths: [source], repositoryOwner: platform,
    }));
  });

  it("requires policy only for reachable explicit routes in the activated scope", () => {
    const app = application({ routeCoverage: { paths: ["src/modules/orders/presentation"] } });
    const facts = { entryObserved: true, routes: [
      routeFact(), routeFact({ method: "HEAD", synthetic: true }),
      routeFact({ url: "/branch", reachable: false }),
      routeFact({ path: `${unitPath("billing")}/presentation/routes.ts`, url: "/billing" }),
    ] };
    expect(fastifyRuleApplications(app)).toContainEqual(expect.objectContaining({
      ruleId: "HTTP-012", paths: [`${unitPath("orders")}/presentation`], repositoryOwner: commerce,
    }));
    expect(evaluate(app, facts).findings.filter(({ ruleId }) => ruleId === "HTTP-012")).toEqual([
      expect.objectContaining({ details: expect.stringContaining("GET /orders") }),
    ]);
    app.architecture.fastify!.routes = [routeContract()];
    expect(ids(evaluate(app, facts))).not.toContain("HTTP-012");
    Reflect.deleteProperty(app.architecture.fastify!, "routeCoverage");
    app.architecture.fastify!.routes = [];
    expect(ids(evaluate(app, facts))).not.toContain("HTTP-012");
  });

  it("checks limiter registration, max and time window independently", () => {
    const app = application({ options: { rateLimit: { max: 42, timeWindowMs: 30000 } } });
    const factory = `${root}/src/app/assembly/index.ts`;
    const facts = { entryObserved: true, files: [factory], routes: [], registrations: [], lifecycle: [], options: [] };
    expect(ids(evaluate(app, facts))).toContain("HTTP-013");

    const wrong = evaluate(app, { ...facts, options: [{ path: factory, scope: "application", reachable: true,
      plugin: "@fastify/rate-limit", optionsKnown: true, options: { max: 50, timeWindow: 60000 } }] });
    expect(ids(wrong)).toEqual(expect.arrayContaining(["HTTP-014", "HTTP-015"]));
    expect(ids(wrong)).not.toContain("HTTP-013");

    const unresolved = evaluate(app, { ...facts, options: [{ path: factory, scope: "application", reachable: true,
      plugin: "@fastify/rate-limit", optionsKnown: false }] });
    expect(unresolved.unknown.map(({ ruleIds }) => ruleIds.flat())).toEqual(expect.arrayContaining([["HTTP-014"], ["HTTP-015"]]));
    expect(ids(unresolved)).not.toContain("HTTP-013");
  });

  it("checks statically declared CORS, Helmet, multipart and JWT plugin parameters", () => {
    const app = application({ options: {
      cors: { origin: { env: "WEB_ORIGIN" }, credentials: true, rejectInvalidOrigin: false },
      rateLimit: null, helmet: true,
      multipart: { fileSize: 1024, files: 2, fields: 3, parts: 5, fieldSize: 2048, fieldNameSize: 64, throwFileSizeLimit: true },
      jwt: { secretEnv: "JWT_SECRET" }, openapiExport: null, openapiPublication: null,
    } });
    const factory = `${root}/src/app/assembly/index.ts`;
    const option = (plugin: string, options = {}) => ({ path: factory, scope: "application", reachable: true,
      plugin, optionsKnown: true, options });
    const result = evaluate(app, { files: [factory], routes: [], registrations: [], lifecycle: [], unknown: [], options: [
      option("@fastify/cors", { origin: { $env: "WEB_ORIGIN" }, credentials: true }),
      option("@fastify/helmet"),
      option("@fastify/multipart", { throwFileSizeLimit: true,
        limits: { fileSize: 1024, files: 2, fields: 3, parts: 5, fieldSize: 2048, fieldNameSize: 64 } }),
      option("@fastify/jwt", { secret: { $env: "JWT_SECRET" } }),
    ] });

    expect(ids(result).filter((ruleId) => Number(ruleId.slice(5)) >= 16)).toEqual([]);
    expect(result.unknown).toEqual([]);
    const unsafeHelmet = evaluate(app, { files: [factory], routes: [], registrations: [], lifecycle: [], options: [
      option("@fastify/helmet", { xContentTypeOptions: false }),
    ] });
    expect(ids(unsafeHelmet)).toContain("HTTP-029");
  });

  it("checks Swagger registration and the declared OpenAPI publication route", () => {
    const app = application({ options: {
      cors: null, rateLimit: null, helmet: false, multipart: null, jwt: null,
      openapiExport: { artifact: "dist/openapi.json" }, openapiPublication: { route: "/openapi.json" },
    } });
    const factory = `${root}/src/app/assembly/index.ts`;
    const facts = { files: [factory], routes: [{ path: factory, line: 12, method: "GET", url: "/openapi.json",
      reachable: true, handlerReturnsSwagger: true }], registrations: [], lifecycle: [], unknown: [],
    options: [{ path: factory, scope: "application", reachable: true, plugin: "@fastify/swagger", optionsKnown: true, options: {} }] };
    const result = evaluate(app, facts);
    expect(ids(result)).not.toEqual(expect.arrayContaining(["HTTP-032", "HTTP-033"]));
    facts.routes[0].handlerReturnsSwagger = false;
    expect(ids(evaluate(app, facts))).toContain("HTTP-033");
  });

  it("requires the serving application to register Swagger when it publishes a separately exported document", () => {
    const entry = { file: "src/app/assembly/openapi.ts", export: "exportOpenApi" };
    const app = application({ options: {
      openapiExport: { artifact: "dist/openapi.json", entry }, openapiPublication: { route: "/openapi.json" },
    } });
    const factory = `${root}/src/app/assembly/index.ts`;
    const exportedFrom = `${root}/${entry.file}`;
    const result = evaluate(app, { entryObserved: true, options: [],
      routes: [{ path: factory, line: 12, method: "GET", url: "/openapi.json", reachable: true, handlerReturnsSwagger: true }],
      openapiExport: { entryObserved: true, options: [{ path: exportedFrom, scope: "application", reachable: true, plugin: "@fastify/swagger" }] },
    });
    expect(ids(result)).toContain("HTTP-033");
    expect(ids(result)).not.toContain("HTTP-032");
  });

  it("reports a missing configured plugin despite unrelated route or plugin uncertainty", () => {
    const app = application({ options: {
      cors: null, rateLimit: null, helmet: false, multipart: null, jwt: null,
      openapiExport: { artifact: "dist/openapi.json" }, openapiPublication: null,
    } });
    const factory = `${root}/src/app/assembly/index.ts`;
    const result = evaluate(app, { entryObserved: true, files: [factory], routes: [], registrations: [], lifecycle: [],
      options: [], unknown: [
        { path: `${unitPath("billing")}/presentation/routes.ts`, line: 12, reachable: true,
          ruleIds: ["HTTP-007", "HTTP-012"], reason: "Fastify all() has unknown method coverage." },
        { path: `${source}/app/plugins/admin.ts`, line: 20, reachable: true,
          ruleIds: ["HTTP-008"], reason: "A different plugin target could not be resolved." },
        { path: factory, line: 24, reachable: true,
          ruleIds: ["HTTP-007", "HTTP-008"], reason: "A route branch could not be resolved." },
      ] });
    expect(result.findings).toContainEqual(expect.objectContaining({ ruleId: "HTTP-032", path: factory }));
    expect(result.unknown.some(({ ruleIds }) => ruleIds.includes("HTTP-032"))).toBe(false);
  });

  it("keeps plugin registration unknown when the configured factory has an unresolved registration branch", () => {
    const app = application({ options: {
      cors: null, rateLimit: null, helmet: false, multipart: null, jwt: null,
      openapiExport: { artifact: "dist/openapi.json" }, openapiPublication: null,
    } });
    const factory = `${root}/src/app/assembly/index.ts`;
    const result = evaluate(app, { entryObserved: true, files: [factory], routes: [], registrations: [], lifecycle: [],
      options: [], unknown: [{ path: factory, line: 24, reachable: true, registrationScope: "application",
        ruleIds: ["HTTP-007", "HTTP-008"], reason: "A dynamic branch may register another plugin." }] });
    expect(result.findings.some(({ ruleId }) => ruleId === "HTTP-032")).toBe(false);
    expect(result.unknown).toContainEqual(expect.objectContaining({ ruleIds: ["HTTP-032"], path: factory,
      reason: expect.stringContaining(`${factory}:24: A dynamic branch may register another plugin.`) }));
  });

  it("leaves plugin registration unresolved when its declared factory was not observed", () => {
    const app = application({ options: {
      cors: null, rateLimit: null, helmet: false, multipart: null, jwt: null,
      openapiExport: { artifact: "dist/openapi.json" }, openapiPublication: null,
    } });
    const factory = `${root}/src/app/assembly/index.ts`;
    const result = evaluate(app, { entryObserved: false, options: [], unknown: [] });
    expect(result.findings.some(({ ruleId }) => ruleId === "HTTP-032")).toBe(false);
    expect(result.unknown).toContainEqual(expect.objectContaining({ ruleIds: ["HTTP-032"], path: factory,
      reason: expect.stringContaining("entry could not be observed") }));
  });

  it("keeps declaration coverage unknown where a dynamic registration can hide routes", () => {
    const app = application({ routeCoverage: { paths: ["src/modules/orders/presentation"] } });
    const unrelated = { path: `${unitPath("billing")}/presentation/routes.ts`, line: 12,
      reachable: true, ruleIds: ["HTTP-007", "HTTP-012"], reason: "Dynamic URL in billing" };
    expect(evaluate(app, { entryObserved: true, unknown: [unrelated] }).unknown.some(({ ruleIds }) =>
      ruleIds.includes("HTTP-012"))).toBe(false);
    const facts = { entryObserved: true, unknown: [{ path: `${source}/app/assembly/index.ts`, line: 12,
      reachable: true, ruleIds: ["HTTP-008"], reason: "Dynamic plugin" }] };
    const result = evaluate(app, facts);
    expect(ids(result)).not.toContain("HTTP-012");
    expect(result.unknown).toContainEqual(expect.objectContaining({
      ruleIds: ["HTTP-012"], path: `${unitPath("orders")}/presentation`, reason: expect.stringContaining("Dynamic plugin"),
    }));
  });

  it("requires the configured factory only when inventory proves it is absent", () => {
    const app = application({});
    const expected = `${root}/src/app/assembly/index.ts`;
    expect(evaluate(app, { routes: [] }).findings.map(({ ruleId }) => ruleId)).not.toContain("HTTP-010");
    expect(evaluate(app, { routes: [] }, { files: [] }).findings)
      .toContainEqual(expect.objectContaining({ ruleId: "HTTP-010", path: expected }));
    const ignored = evaluate(app, { routes: [] }, { files: [], ignored: [expected] });
    expect(ignored.findings.map(({ ruleId }) => ruleId)).not.toContain("HTTP-010");
    expect(ignored.unknown).toContainEqual(expect.objectContaining({ ruleIds: ["HTTP-010"], path: expected }));
  });

  it("requires reachable module registrations to appear in the Fastify module map", () => {
    const app = application({});
    const registration = { path: `${source}/app/assembly/build-app.ts`, target: `${unitPath("orders")}/register-http.ts`,
      reachable: true, scope: "application", line: 8, column: 3 };
    expect(evaluate(app, { registrations: [registration] }).findings)
      .toContainEqual(expect.objectContaining({ ruleId: "HTTP-011", path: registration.path }));
    app.architecture.fastify!.modules.orders = "src/modules/orders/register-http.ts";
    expect(evaluate(app, { registrations: [registration] }).findings.map(({ ruleId }) => ruleId)).not.toContain("HTTP-011");
  });

  it("allows route declarations only in module presentation and application assembly/plugins", () => {
    const app = application({ routes: [
      routeContract(),
      routeContract({ file: "src/app/assembly/routes.ts", kind: "technical", url: "/admin" }),
      routeContract({ file: "src/app/plugins/routes.ts", kind: "technical", url: "/metrics" }),
      routeContract({ file: "src/app/assembly/business.ts", kind: "business", url: "/wrong-business" }),
      routeContract({ file: "src/modules/orders/presentation/technical.ts", kind: "technical", url: "/wrong-location" }),
    ] });
    const facts = {
      routes: [
        routeFact(),
        routeFact({ path: `${source}/app/assembly/routes.ts`, url: "/admin" }),
        routeFact({ path: `${source}/app/plugins/routes.ts`, url: "/metrics" }),
        routeFact({ path: `${unitPath("orders")}/composition/routes.ts`, url: "/wrong-composition" }),
        routeFact({ path: `${source}/app/bootstrap/routes.ts`, url: "/wrong-bootstrap" }),
        routeFact({ path: `${source}/app/assembly/business.ts`, url: "/wrong-business" }),
        routeFact({ path: `${source}/app/plugins/unconfigured.ts`, url: "/unconfigured" }),
        routeFact({ path: `${unitPath("orders")}/presentation/technical.ts`, url: "/wrong-location" }),
      ],
    };

    expect(ids(evaluate(app, facts))).toEqual(["HTTP-001", "HTTP-001", "HTTP-001", "HTTP-001", "HTTP-001"]);
    expect(evaluate(app, facts).findings.map(({ path }) => path)).toEqual([
      `${unitPath("orders")}/composition/routes.ts`, `${source}/app/bootstrap/routes.ts`,
      `${source}/app/assembly/business.ts`, `${source}/app/plugins/unconfigured.ts`,
      `${unitPath("orders")}/presentation/technical.ts`,
    ]);
  });

  it("checks only declared body, params and query requirements and diagnoses recognized absence independently", () => {
    const declared = routeContract({ url: "/orders/:id", body: true, query: true });
    const app = application({ routes: [declared] });
    const fact = routeFact({ url: declared.url, schema: {
      body: null,
      params: { type: "object", required: ["id"] },
      querystring: null,
      response: {},
    } });

    expect(ids(evaluate(app, { routes: [fact] }))).toEqual(["HTTP-002", "HTTP-004"]);
    expect(ids(evaluate(application({ routes: [routeContract({ body: false, query: false, success: [], errors: [] })] }), {
      routes: [routeFact({ schema: { body: null, params: null, querystring: null, response: null } })],
    }))).toEqual([]);
  });

  it("recognizes Fastify named and wildcard path parameters and leaves unsupported patterns unknown", () => {
    const named = routeContract({ url: "/files/file-:id(\\d+)" });
    const namedResult = evaluate(application({ routes: [named] }), { routes: [routeFact({ url: named.url, schema: {
      body: null, params: null, querystring: null, response: null,
    } })] });
    expect(ids(namedResult)).toEqual(["HTTP-003"]);

    const wildcard = routeContract({ url: "/files/*" });
    expect(fastifyRuleApplications(application({ routes: [wildcard] })).some(({ ruleId }) => ruleId === "HTTP-003")).toBe(true);

    const unsupported = routeContract({ url: "/files/{id}" });
    const unsupportedResult = evaluate(application({ routes: [unsupported] }), { routes: [routeFact({ url: unsupported.url })] });
    expect(ids(unsupportedResult)).toEqual([]);
    expect(unsupportedResult.unknown).toContainEqual(expect.objectContaining({ ruleIds: ["HTTP-003"] }));
  });

  it("does not diagnose a schema whose binding is unknown, and keeps that uncertainty separate from other rules", () => {
    const app = application({ routes: [routeContract({ body: true, query: true })] });
    const fact = routeFact({ schema: { body: { unknown: true }, params: null, querystring: null, response: null } });
    const result = evaluate(app, { routes: [fact], unknown: [{
      path: fact.path, line: fact.line, column: fact.column, ruleIds: ["HTTP-002"], reason: "dynamic schema binding",
    }] });

    expect(ids(result)).toEqual(["HTTP-004"]);
    expect(result.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleIds: ["HTTP-002"], path: fact.path }),
    ]));
    expect(result.unknown.filter(({ ruleIds }) => ruleIds.includes("HTTP-002"))).toHaveLength(1);
  });

  it("preserves known missing body and response findings beside unresolved routes in the same file", () => {
    const file = "src/modules/orders/presentation/routes.ts";
    const app = application({ routes: [
      routeContract({ file, method: "POST", url: "/dynamic", body: true, success: [
        { status: 200, contentType: "application/json" },
      ] }),
      routeContract({ file, method: "POST", url: "/missing", body: true, success: [
        { status: 200, contentType: "application/json" },
      ] }),
    ] });
    const path = `${unitPath("orders")}/presentation/routes.ts`;
    const result = evaluate(app, {
      routes: [
        routeFact({ path, line: 4, column: 3, method: "POST", url: "/dynamic", schema: {
          body: { unknown: true }, params: null, querystring: null, response: { unknown: true },
        } }),
        routeFact({ path, line: 20, column: 3, method: "POST", url: "/missing", schema: {
          body: null, params: null, querystring: null, response: null,
        } }),
      ],
      unknown: [
        { path, line: 4, column: 3, ruleIds: ["HTTP-002"], reason: "dynamic body schema" },
        { path, line: 4, column: 3, ruleIds: ["HTTP-005"], reason: "dynamic response schema" },
      ],
    });

    expect(ids(result)).toEqual(["HTTP-002", "HTTP-005"]);
    expect(result.findings.map(({ line }) => line)).toEqual([20, 20]);
    expect(result.unknown.map(({ ruleIds, line }) => [ruleIds[0], line])).toEqual([
      ["HTTP-002", 4], ["HTTP-005", 4],
    ]);
  });

  it("does not let a different source location's unknown suppress route placement or lifecycle findings", () => {
    const compositionPath = `${unitPath("orders")}/composition/routes.ts`;
    const serverPath = `${unitPath("orders")}/presentation/server.ts`;
    const result = evaluate(application(), {
      routes: [routeFact({ path: compositionPath, line: 20 })],
      lifecycle: [{ path: serverPath, line: 20, column: 3, kind: "listen" }],
      unknown: [
        { path: compositionPath, line: 2, column: 3, ruleIds: ["HTTP-001"], reason: "unresolved route" },
        { path: serverPath, line: 2, column: 3, ruleIds: ["SERVER-001"], reason: "unresolved call" },
      ],
    });

    expect(ids(result)).toEqual(["HTTP-001", "SERVER-001"]);
  });

  it("checks success and error response schemas against each declared status and content type", () => {
    const app = application({ routes: [routeContract({
      success: [{ status: 200, contentType: "application/json" }],
      errors: [{ status: 400, contentType: "application/problem+json" }],
    })] });
    const fact = routeFact({ schema: { body: null, params: null, querystring: null, response: {
      200: { content: { "application/json": { schema: { type: "object" } } } },
      400: { content: { "application/json": { schema: { type: "object" } } } },
    } } });

    expect(ids(evaluate(app, { routes: [fact] }))).toEqual(["HTTP-006"]);
    expect(ids(evaluate(application({ routes: [routeContract({
      success: [{ status: 200, contentType: "application/json" }],
      errors: [{ status: 400, contentType: "application/json" }],
    })] }), { routes: [routeFact({ schema: { body: null, params: null, querystring: null, response: null } })] })))
      .toEqual(["HTTP-005", "HTTP-006"]);
  });

  it("keeps unresolved response bindings unknown for both response obligations", () => {
    const app = application({ routes: [routeContract({
      success: [{ status: 200, contentType: "application/json" }],
      errors: [{ status: 400, contentType: "application/json" }],
    })] });
    const result = evaluate(app, { routes: [routeFact({
      schema: { body: null, params: null, querystring: null, response: { unknown: true } },
    })] });

    expect(ids(result)).toEqual([]);
    expect(result.unknown.map(({ ruleIds }) => ruleIds[0])).toEqual(["HTTP-005", "HTTP-006"]);
  });

  it("accepts matching response schemas under Fastify status-class and default keys", () => {
    const app = application({ routes: [routeContract({
      success: [{ status: 201, contentType: "application/json" }],
      errors: [{ status: 503, contentType: "application/problem+json" }],
    })] });
    const fact = routeFact({ schema: { body: null, params: null, querystring: null, response: {
      "2xx": { type: "object" },
      default: { content: { "application/problem+json": { schema: { type: "object" } } } },
    } } });

    expect(ids(evaluate(app, { routes: [fact] }))).toEqual([]);
  });

  it("accepts Fastify response shorthand as JSON and respects exact status precedence", () => {
    const declared = routeContract({ success: [{ status: 200, contentType: "application/json" }] });
    const app = application({ routes: [declared] });
    const shorthand = routeFact({ schema: { body: null, params: null, querystring: null, response: {
      200: { type: "object", properties: { ok: { type: "boolean" } } },
    } } });
    expect(ids(evaluate(app, { routes: [shorthand] }))).toEqual([]);

    const exactEmptyWithStatusClass = routeFact({ schema: { body: null, params: null, querystring: null, response: {
      200: { content: { "text/plain": { schema: { type: "string" } } } }, "2xx": { type: "object" },
    } } });
    expect(ids(evaluate(app, { routes: [exactEmptyWithStatusClass] }))).toEqual(["HTTP-005"]);
  });

  it("treats an unresolved nested response content schema as unknown", () => {
    const app = application({ routes: [routeContract({
      success: [{ status: 200, contentType: "application/json" }],
    })] });
    const result = evaluate(app, { routes: [routeFact({
      schema: { body: null, params: null, querystring: null, response: {
        200: { content: { "application/json": { schema: { unknown: true } } } },
      } },
    })] });

    expect(ids(result)).toEqual([]);
    expect(result.unknown.map(({ ruleIds }) => ruleIds[0])).toEqual(["HTTP-005"]);
  });

  it("reports duplicate reachable method/full-URL pairs and ignores unreachable duplicates", () => {
    const app = application();
    const first = routeFact({ url: "/shared", line: 2 });
    const second = routeFact({ path: `${unitPath("billing")}/presentation/routes.ts`, method: "get", url: "/shared", line: 7 });
    const unreachable = routeFact({ path: `${unitPath("billing")}/presentation/private.ts`, url: "/shared", reachable: false, line: 9 });
    const result = evaluate(app, { routes: [first, second, unreachable] });

    expect(ids(result)).toEqual(["HTTP-007"]);
    expect(result.findings[0]).toMatchObject({ ruleId: "HTTP-007", path: second.path, line: second.line });
  });

  it("requires explicit module entries to be reached through the nested registration tree", () => {
    const modules = { orders: moduleEntry("orders"), billing: moduleEntry("billing") };
    const app = application({ modules });
    const ordersEntry = `${root}/${moduleEntry("orders")}`;
    const billingEntry = `${root}/${moduleEntry("billing")}`;
    const ordersImplementation = `${unitPath("orders")}/fastify-plugin.ts`;
    const billingImplementation = `${unitPath("billing")}/fastify-plugin.ts`;
    const facts = { registrations: [
      { path: `${source}/app/assembly/index.ts`, line: 1, column: 1, target: ordersEntry, implementationTarget: ordersImplementation, prefix: "/orders", scope: "application" },
      { path: ordersImplementation, line: 3, column: 1, target: billingEntry, implementationTarget: billingImplementation, prefix: "/billing", scope: `${ordersImplementation}#register` },
    ] };

    expect(ids(evaluate(app, facts))).toEqual([]);
    expect(ids(evaluate(app, { registrations: [
      { path: `${source}/app/assembly/index.ts`, line: 1, column: 1, target: ordersEntry, scope: "application" },
      { path: `${root}/src/plugins/orphan.ts`, line: 2, column: 1, target: billingEntry, scope: `${root}/src/plugins/orphan.ts#register` },
    ] }))).toContain("HTTP-008");
  });

  it("counts public facade registrations but does not count direct private implementation registration", () => {
    const facade = `${root}/${moduleEntry("orders")}`;
    const implementation = `${unitPath("orders")}/fastify-plugin.ts`;
    const app = application({ modules: { orders: moduleEntry("orders") } });
    const result = evaluate(app, { registrations: [{
      path: `${source}/app/assembly/index.ts`, line: 1, column: 1,
      target: implementation, implementationTarget: implementation, scope: "application",
    }] });

    expect(result.findings).toContainEqual(expect.objectContaining({ ruleId: "HTTP-008", path: facade }));
  });

  it("counts a statically registered facade with unknown prefix while preserving HTTP-007 uncertainty", () => {
    const facade = `${root}/${moduleEntry("orders")}`;
    const app = application({ modules: { orders: moduleEntry("orders") } });
    const result = evaluate(app, {
      registrations: [{
        path: `${source}/app/assembly/index.ts`, line: 1, column: 1,
        target: facade, implementationTarget: `${unitPath("orders")}/fastify-plugin.ts`,
        prefix: null, prefixKnown: false, scope: "application",
      }],
      unknown: [{
        path: `${source}/app/assembly/index.ts`, reachable: true,
        ruleIds: ["HTTP-007"], reason: "dynamic registration prefix",
      }],
    });

    expect(ids(result)).not.toContain("HTTP-008");
    expect(result.unknown).toContainEqual(expect.objectContaining({ ruleIds: ["HTTP-007"] }));
  });

  it("keeps dynamic module registration unknown without letting another HTTP unknown hide a violation", () => {
    const app = application({ modules: { orders: moduleEntry("orders"), billing: moduleEntry("billing") } });
    const result = evaluate(app, {
      registrations: [],
      unknown: [{ path: `${source}/app/assembly/index.ts`, line: 2, column: 1, ruleIds: ["HTTP-008"], reason: "dynamic plugin target" }],
    });
    expect(ids(result)).not.toContain("HTTP-008");
    expect(result.unknown).toContainEqual(expect.objectContaining({ ruleIds: ["HTTP-008"] }));

    const unrelated = evaluate(app, {
      registrations: [],
      unknown: [{ path: `${source}/app/assembly/index.ts`, line: 2, column: 1, ruleIds: ["HTTP-002"], reason: "schema binding" }],
    });
    expect(ids(unrelated)).toEqual(["HTTP-008", "HTTP-008"]);
  });

  it("does not let unreachable local unknowns change application duplicate or registration checks", () => {
    const app = application({ modules: { orders: moduleEntry("orders") } });
    const result = evaluate(app, {
      routes: [routeFact({ url: "/same" }), routeFact({
        path: `${unitPath("billing")}/presentation/routes.ts`, url: "/same", reachable: true,
      })],
      registrations: [],
      unknown: [
        { path: `${source}/modules/orders/local-plugin.ts`, reachable: false, ruleIds: ["HTTP-008"], reason: "local dynamic registration" },
        { path: `${source}/modules/billing/presentation/routes.ts`, reachable: false, ruleIds: ["HTTP-007"], reason: "unreachable local route" },
      ],
    });

    expect(ids(result)).toEqual(["HTTP-007", "HTTP-008"]);
    expect(result.unknown).toEqual([]);
  });

  it("treats absent autoload registrations as unknown and checks available Knip entry evidence", () => {
    const app = application({
      registration: "autoload",
      modules: { orders: moduleEntry("orders"), billing: moduleEntry("billing") },
      autoloadEntries: ["src/modules/*/index.ts"],
    });
    const unavailable = evaluate(app, { registrations: [] });
    expect(ids(unavailable)).not.toContain("HTTP-008");
    expect(unavailable.unknown.map(({ ruleIds }) => ruleIds[0])).toEqual(["HTTP-008", "HTTP-008", "TOOLING-010"]);
    const disconnected = evaluate(app, { registrations: [], entryObserved: true });
    expect(ids(disconnected).filter((id) => id === "HTTP-008")).toEqual(["HTTP-008", "HTTP-008"]);

    const missing = evaluate(app, { registrations: [] }, { knipEntries: [] });
    expect(ids(missing)).toContain("TOOLING-010");
    expect(missing.unknown.some(({ ruleIds }) => ruleIds.includes("TOOLING-010"))).toBe(false);

    const globNotExact = evaluate(app, { registrations: [] }, { knipEntries: ["src/modules/orders/index.ts", "src/modules/billing/index.ts"] });
    expect(ids(globNotExact)).not.toContain("TOOLING-010");
    expect(globNotExact.unknown.some(({ ruleIds }) => ruleIds.includes("TOOLING-010"))).toBe(true);

    const concreteMissing = evaluate(app, { registrations: [] }, { knipEntries: ["src/modules/orders/other.ts"] });
    expect(ids(concreteMissing)).toContain("TOOLING-010");
    expect(concreteMissing.unknown.some(({ ruleIds }) => ruleIds.includes("TOOLING-010"))).toBe(true);

    const exactPattern = evaluate(app, { registrations: [] }, { knipEntries: ["src/modules/*/index.ts"] });
    expect(ids(exactPattern)).not.toContain("TOOLING-010");
    expect(exactPattern.unknown.some(({ ruleIds }) => ruleIds.includes("TOOLING-010"))).toBe(false);

    const broad = application({ registration: "autoload", autoloadEntries: ["src/**/*"] });
    const broadResult = evaluate(broad, { registrations: [] }, { knipEntries: ["src/**/*"] });
    expect(broadResult.unknown.some(({ ruleIds }) => ruleIds.includes("TOOLING-010"))).toBe(true);
  });

  it("accepts a statically observed autoload registration for the configured module entry", () => {
    const entry = moduleEntry("orders");
    const app = application({ registration: "autoload", modules: { orders: entry }, autoloadEntries: ["src/modules/*/index.ts"] });
    const result = evaluate(app, { registrations: [{
      path: `${source}/app/assembly/index.ts`, line: 5, column: 3,
      target: `${root}/${entry}`, scope: "application",
    }] }, { knipEntries: ["src/modules/*/index.ts"] });

    expect(ids(result)).toEqual([]);
    expect(result.unknown).toEqual([]);
  });

  it("keeps listening and SIGINT/SIGTERM lifecycle handling in app bootstrap", () => {
    const app = application();
    const result = evaluate(app, { lifecycle: [
      { path: `${unitPath("orders")}/presentation/server.ts`, line: 9, column: 1, kind: "listen", reachable: true },
      { path: `${source}/app/bootstrap/server.ts`, line: 10, column: 1, kind: "listen", reachable: true },
      { path: `${source}/app/assembly/shutdown.ts`, line: 11, column: 1, kind: "signal", signal: "SIGTERM", reachable: true },
      { path: `${source}/app/bootstrap/shutdown.ts`, line: 12, column: 1, kind: "signal", signal: "SIGINT", reachable: true },
      { path: `${source}/app/assembly/other.ts`, line: 13, column: 1, kind: "signal", signal: "SIGHUP", reachable: true },
      { path: `${unitPath("orders")}/presentation/local.ts`, line: 14, column: 1, kind: "listen", reachable: false },
    ] });

    expect(ids(result)).toEqual(["SERVER-001", "SERVER-002", "SERVER-001"]);
  });

  it("excludes explicitly classified test paths from Fastify source requirements", () => {
    const testFile = `${unitPath("orders")}/presentation/routes.test.ts`;
    const app = application({ routes: [routeContract({ file: "src/modules/orders/presentation/routes.test.ts", body: true })] });
    const result = evaluate(app, { routes: [routeFact({ path: testFile, schema: { body: null, params: null, querystring: null, response: null } })] }, { testPaths: [testFile] });

    expect(ids(result)).toEqual([]);
    expect(result.unknown).toEqual([]);
  });
});
