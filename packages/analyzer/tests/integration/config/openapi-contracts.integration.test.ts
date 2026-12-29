/*
 * @scenario-id monoatlas-openapi-contract-import
 * @targets package:analyzer
 * @scenario imports validated local OpenAPI 3.0 and 3.1 documents into explicit Fastify route contracts
 * @flow Parse a bounded local specification → validate OpenAPI structure and references → project routes through explicit source mappings.
 * @expect Imported contracts preserve mapped ownership, request inputs, exact response MIME requirements, fingerprints and projection limitations.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse, parseDocument } from "yaml";

import { loadConfigurationFiles, patchConfigurationFiles, readConfigurationFiles } from "#src/features/configuration/composition/operations/node.js";
import { resolveOpenApiContracts } from "#src/features/configuration/infrastructure/files/openapi-contracts.js";
import { authorRepositoryConfiguration, getDisabledHttpRuntimeOptions } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];

function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-openapi-contracts-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "apps/api"), { recursive: true });
  return root;
}

function write(root: string, file: string, source: string) {
  const absolute = path.join(root, "apps/api", file);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, source);
}

interface Route {
  url: string; file: string; method: string; kind: string; body: boolean; query: boolean; success: unknown[]; errors: unknown[];
}
interface FastifyFixture {
  applications: { api: { description?: string; architecture: { fastify: {
    routes: Route[]; openapiEvidence?: { file: string; fingerprint: string; limitations: { reason: string }[]; importedRoutes: unknown[] };
  } } } };
}
function configuration(openapi: unknown, routes: Route[] = []) {
  return {
    workspaces: { api: { root: "apps/api" } },
    applications: { api: {
      workspaceId: "api",
      architecture: {
        directories: { source: "src" },
        fastify: { version: 1, registration: "explicit", entry: { file: "src/app/assembly/build-app.ts", export: "buildApp" },
          modules: {}, autoloadEntries: [], routes, openapi, options: getDisabledHttpRuntimeOptions() },
      },
    } },
  } as FastifyFixture;
}

function document(version: string, { pathName = "/orders/{orderId}", responses }: { pathName?: string; responses?: object } = {}) {
  return {
    openapi: version,
    info: { title: "Orders API", version: "1.0.0" },
    paths: {
      [pathName]: {
        parameters: [{ $ref: "#/components/parameters/orderId" }],
        get: {
          parameters: [{ name: "include", in: "query", schema: { type: "boolean" } }],
          responses: responses ?? {
            "200": { description: "Order", content: { "application/json": { schema: { $ref: "#/components/schemas/order" } } } },
            "404": { description: "Missing", content: { "application/problem+json": { schema: { type: "object" } } } },
          },
        },
      },
    },
    components: {
      parameters: { orderId: { name: "orderId", in: "path", required: true, schema: { type: "string" } } },
      schemas: { order: { type: "object", properties: { id: { type: "string" } } } },
    },
  };
}

function mappings(file = "openapi/api.yaml", url = "/orders/:orderId") {
  return {
    file,
    prefix: "",
    operations: [{ method: "GET" as const, url, file: "src/modules/orders/presentation/routes.ts", kind: "business" as const }],
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("OpenAPI Fastify contract input", () => {
  it("round-trips canonical OpenAPI choices without persisting imported route evidence", () => {
    const root = repository();
    const config = repositoryModelConfig({
      apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }],
      packages: [], unmanaged: [],
    });
    config.applications.api.architecture.fastify = {
      version: 1,
      registration: "explicit",
      options: getDisabledHttpRuntimeOptions(),
      entry: { file: "src/app/assembly/build-app.ts", export: "buildApp" },
      modules: { orders: "src/modules/orders/register-http.ts" },
      autoloadEntries: [],
      routes: [],
      openapi: mappings(),
    };
    const authored = authorRepositoryConfiguration(config);
    const configPath = path.join(root, ".monoatlas/config.yaml");
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(authored));
    const specPath = path.join(root, "services/api/openapi/api.yaml");
    fs.mkdirSync(path.dirname(specPath), { recursive: true });
    fs.writeFileSync(specPath, JSON.stringify(document("3.1.1")));

    const loaded = loadConfigurationFiles(root);
    const target = structuredClone(loaded.parsed) as FastifyFixture;
    const manual = { file: "src/modules/orders/presentation/routes.ts", kind: "business", method: "GET", url: "/health",
      body: false, query: false, success: [], errors: [] };
    target.applications.api.architecture.fastify.routes.push(manual);
    const writes = patchConfigurationFiles(loaded, target);

    expect(writes.map(({ path: file }) => file)).toEqual([".monoatlas/config.yaml"]);
    const persisted: unknown = parse(writes[0].contents ?? "");
    const http = "applications.api.architecture.extensions.http";
    expect(persisted).toHaveProperty(`${http}.decisions.openapi-import`, mappings());
    expect(persisted).not.toHaveProperty(`${http}.openapiEvidence`);
    expect(persisted).toHaveProperty(`${http}.routes`, [manual]);
    const updated = readConfigurationFiles((file) => file === ".monoatlas/config.yaml" ? writes[0].contents ?? undefined : undefined, { root });
    expect((updated.parsed as FastifyFixture).applications.api.architecture.fastify.routes.map(({ url }) => url)).toEqual(["/health", "/orders/:orderId"]);
    expect((updated.parsed as FastifyFixture).applications.api.architecture.fastify.routes[0]).toEqual(manual);
    expect(Reflect.get((updated.authored as typeof authored).applications.api.architecture.extensions.http as object, "openapiEvidence")).toBeUndefined();
  });

  it.each(["3.0.3", "3.1.1"])("imports OpenAPI %s request and exact response requirements", (version) => {
    const root = repository();
    write(root, "openapi/api.yaml", JSON.stringify(document(version)));

    const parsed = resolveOpenApiContracts(configuration(mappings()), root);
    const fastify = parsed.applications.api.architecture.fastify;

    expect(fastify.routes).toEqual([{
      file: "src/modules/orders/presentation/routes.ts",
      kind: "business",
      method: "GET",
      url: "/orders/:orderId",
      body: false,
      query: true,
      success: [{ status: 200, contentType: "application/json" }],
      errors: [{ status: 404, contentType: "application/problem+json" }],
    }]);
    expect(fastify.openapiEvidence).toEqual(expect.objectContaining({
      file: "openapi/api.yaml",
      fingerprint: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
      limitations: [],
      importedRoutes: [{ method: "GET", url: "/orders/:orderId", file: "src/modules/orders/presentation/routes.ts", kind: "business" }],
    }));
  });

  it("reports bodyless and range response forms as projection limitations", () => {
    const root = repository();
    const spec = document("3.1.1", { responses: {
      "204": { description: "Deleted" },
      "4XX": { description: "Client error", content: { "application/problem+json": { schema: { type: "object" } } } },
      default: { description: "Other", content: { "application/json": { schema: { type: "object" } } } },
    } });
    write(root, "openapi/api.yaml", JSON.stringify(spec));

    const fastify = resolveOpenApiContracts(configuration(mappings()), root).applications.api.architecture.fastify;

    expect(fastify.routes[0].success).toEqual([]);
    expect(fastify.routes[0].errors).toEqual([]);
    expect(fastify.openapiEvidence!.limitations.map(({ reason }) => reason)).toEqual([
      "Response 204 is defined as bodyless by HTTP and is not an exact content-schema requirement.",
      "Response status '4XX' cannot be represented as an exact MonoAtlas response requirement.",
      "Response status 'default' cannot be represented as an exact MonoAtlas response requirement.",
    ]);
  });

  it("does not replace manually declared policies and rejects overlaps", () => {
    const root = repository();
    write(root, "openapi/api.yaml", JSON.stringify(document("3.0.3")));
    const manual = {
      file: "src/modules/orders/presentation/routes.ts", kind: "business", method: "GET", url: "/orders/:orderId",
      body: false, query: false, success: [], errors: [],
    };

    const combined = resolveOpenApiContracts(configuration(mappings(), [{ ...manual, url: "/health" }]), root)
      .applications.api.architecture.fastify.routes;
    expect(combined.map(({ url }) => url)).toEqual(["/health", "/orders/:orderId"]);

    expect(() => resolveOpenApiContracts(configuration(mappings(), [manual]), root))
      .toThrow("is also declared in architecture.fastify.routes");
  });

  it("rejects remote references and mappings that do not match an operation without network reads", () => {
    const root = repository();
    const spec = document("3.1.1");
    Object.assign(spec.components.schemas, { order: { $ref: "https://example.invalid/order.json" } });
    write(root, "openapi/api.yaml", JSON.stringify(spec));

    expect(() => resolveOpenApiContracts(configuration(mappings()), root)).toThrow("external OpenAPI reference is unsupported");
    write(root, "openapi/api.yaml", JSON.stringify(document("3.1.1")));
    expect(() => resolveOpenApiContracts(configuration(mappings("openapi/api.yaml", "/orders/:id")), root))
      .toThrow("add an explicit source mapping for OpenAPI operation");
  });

  it("rejects authored evidence and malformed operation mappings with actionable errors", () => {
    const root = repository();
    write(root, "openapi/api.yaml", JSON.stringify(document("3.1.1")));
    const authoredEvidence = configuration(mappings());
    authoredEvidence.applications.api.architecture.fastify.openapiEvidence = {
      file: "openapi/api.yaml", fingerprint: "sha256:fake", limitations: [], importedRoutes: [],
    };
    expect(() => resolveOpenApiContracts(authoredEvidence, root)).toThrow("openapiEvidence is read-only");

    expect(() => resolveOpenApiContracts(configuration({
      ...mappings(), operations: [null],
    }), root)).toThrow("operations.0 must be a complete source mapping");
  });

  it("applies only the explicitly configured registration prefix", () => {
    const root = repository();
    const source = document("3.1.1");
    Object.assign(source.paths, { "/": { get: { responses: { 200: {
      description: "Root", content: { "application/json": { schema: { type: "object" } } },
    } } } } });
    write(root, "openapi/api.yaml", JSON.stringify(source));
    const spec = mappings();
    spec.prefix = "/v1";
    spec.operations[0].url = "/v1/orders/:orderId";
    spec.operations.push({ ...spec.operations[0], url: "/v1" });

    const fastify = resolveOpenApiContracts(configuration(spec), root).applications.api.architecture.fastify;

    expect(fastify.routes.map(({ url }) => url)).toEqual(["/v1/orders/:orderId", "/v1"]);
  });

  it("validates document shape and confines the file and source mappings to the application", () => {
    const root = repository();
    write(root, "openapi/api.yaml", JSON.stringify({ openapi: "3.1.1", info: {}, paths: {} }));
    expect(() => resolveOpenApiContracts(configuration(mappings()), root)).toThrow("official OpenAPI 3.1 schema");

    write(root, "openapi/api.yaml", JSON.stringify(document("3.1.1")));
    expect(() => resolveOpenApiContracts(configuration(mappings("../api.yaml")), root))
      .toThrow("application-relative .yaml");
    expect(() => resolveOpenApiContracts(configuration({
      ...mappings(), operations: [{ ...mappings().operations[0], file: "other/routes.ts" }],
    }), root)).toThrow("under src/");
  });

  it("rejects symbolic links instead of following them outside the application", () => {
    const root = repository();
    const outside = path.join(os.tmpdir(), `monoatlas-openapi-${process.pid}.yaml`);
    fs.writeFileSync(outside, JSON.stringify(document("3.1.1")));
    fs.mkdirSync(path.join(root, "apps/api/openapi"));
    fs.symlinkSync(outside, path.join(root, "apps/api/openapi/api.yaml"));

    try {
      expect(() => resolveOpenApiContracts(configuration(mappings()), root)).toThrow("symbolic links");
    } finally {
      fs.rmSync(outside, { force: true });
    }
  });

  it("keeps generated routes out of route fragments while verifying the assembled contract", () => {
    const root = repository();
    fs.mkdirSync(path.join(root, ".monoatlas/config"), { recursive: true });
    write(root, "openapi/api.yaml", JSON.stringify(document("3.1.1")));
    const route = {
      file: "src/modules/orders/presentation/routes.ts", kind: "business", method: "GET", url: "/health",
      body: false, query: false, success: [], errors: [],
    };
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), [
      "catalogVersion: 1",
      "workspaces:",
      "  api: { root: apps/api }",
      "applications:",
      "  api: !include config/api.yaml",
      "",
    ].join("\n"));
    fs.writeFileSync(path.join(root, ".monoatlas/config/api.yaml"), [
      "workspaceId: api",
      "profile: { id: node-server, version: 1 }",
      "units: [orders]",
      "architecture:",
      "  directories: { source: src }",
      "  fastify:",
      "    version: 1",
      "    registration: explicit",
      "    entry: { file: src/app.ts, export: buildServer }",
      "    modules: {}",
      "    autoloadEntries: []",
      "    routes: !include config/routes.yaml",
      "    openapi:",
      "      file: openapi/api.yaml",
      "      prefix: /v1",
      "      operations:",
      "        - { method: GET, url: /v1/orders/:orderId, file: src/modules/orders/presentation/routes.ts, kind: business }",
      "",
    ].join("\n"));
    fs.writeFileSync(path.join(root, ".monoatlas/config/routes.yaml"), JSON.stringify([route], null, 2));

    const loaded = loadConfigurationFiles(root);
    expect((loaded.parsed as FastifyFixture).applications.api.architecture.fastify.routes.map(({ url }) => url))
      .toEqual(["/health", "/v1/orders/:orderId"]);
    const target = structuredClone(loaded.parsed) as FastifyFixture;
    target.applications.api.architecture.fastify.routes.unshift({ ...route, url: "/ready" });
    target.applications.api.description = "Reviewed update";

    const originalRoutes = fs.readFileSync(path.join(root, ".monoatlas/config/routes.yaml"), "utf8");
    const writes = patchConfigurationFiles(loaded, target);

    expect(writes.map(({ path: file }) => file)).toEqual([
      ".monoatlas/config/api.yaml", ".monoatlas/config/routes.yaml",
    ]);
    const routesWrite = writes.find(({ path: file }) => file === ".monoatlas/config/routes.yaml");
    const serializedRoutes: unknown = parseDocument(routesWrite?.contents ?? "").toJS();
    expect(serializedRoutes).toMatchObject([{ url: "/ready" }, { url: "/health" }]);
    expect(fs.readFileSync(path.join(root, ".monoatlas/config/routes.yaml"), "utf8")).toBe(originalRoutes);
    expect(writes.find(({ path: file }) => file === ".monoatlas/config/api.yaml")!.contents).not.toContain("openapiEvidence");
  });
});
