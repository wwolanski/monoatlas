/*
 * @scenario-id repoatlas-analyzer-repository-fastify-facts
 * @targets package:analyzer
 * @scenario tracks Fastify factory and receiver aliases while ignoring unrelated and shadowed methods
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: tracks Fastify factory and receiver aliases while ignoring unrelated and shadowed methods
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { evaluateFastifyArchitecture } from "@/domain/architecture/fastify-contract.js";
import { collectFastifyFacts } from "@/infrastructure/repository/fastify-facts.js";

const roots = [];

function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-fastify-facts-"));
  roots.push(root);
  return root;
}

function write(root, relative, source) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, source);
  return relative;
}

function app() {
  return {
    id: "api",
    root: "apps/api",
    workspaceId: "workspace-api",
    architecture: {
      directories: { assembly: "src/app/assembly", bootstrap: "src/app/bootstrap" },
      entries: { assembly: "index.ts" },
      fastify: { entry: { file: "src/app/assembly/index.ts", export: "buildApp" } },
    },
    units: [],
    roles: {},
  };
}

function collect(root, files, application = app()) {
  return collectFastifyFacts({ root, files, application, settings: { root, alias: "@" } });
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("collectFastifyFacts", () => {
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

    expect(facts.routes).toEqual([expect.objectContaining({ path: assembly, method: "GET", url: "/health", reachable: true,
      schema: { body: null, params: null, querystring: null, response: null } })]);
    expect(facts.lifecycle.map(({ kind, signal }) => ({ kind, signal }))).toEqual([
      { kind: "listen", signal: undefined }, { kind: "signal", signal: "SIGTERM" },
    ]);
    expect(facts.lifecycle.every(({ reachable }) => reachable)).toBe(true);
    expect(facts.unknown).toEqual([]);
    expect(facts.errors).toEqual([]);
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

    expect(facts.routes.map(({ url }) => url)).toEqual(["/catalog", "/catalog/:id"]);
    expect(facts.unknown).toEqual([expect.objectContaining({ path: assembly, ruleIds: ["HTTP-001"] })]);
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
      units: [{ id: "orders", path: "apps/api/src/modules/orders", owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "workspace-api" } }],
      architecture: {
        ...app().architecture,
        modules: { orders: { portsAndAdapters: false } },
        fastify: { version: 1, registration: "explicit", entry: { file: "src/app/assembly/index.ts", export: "buildApp" },
          modules: { orders: "src/modules/orders/index.ts" }, autoloadEntries: [], routes: [] },
      },
      roles: { domain: "domain", application: "application", infrastructure: "infrastructure", composition: "composition", presentation: "presentation" },
    };
    const evaluation = evaluateFastifyArchitecture({ application, facts });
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

    expect(facts.routes.map(({ url, reachable }) => ({ url, reachable }))).toEqual([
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
      expect.objectContaining({ path: plugin, ruleIds: ["HTTP-001"], reachable: false }),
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

    expect(facts.routes.map(({ url, reachable }) => ({ url, reachable }))).toEqual([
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

    expect(facts.routes.map(({ url, reachable }) => ({ url, reachable }))).toEqual([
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

    expect(facts.routes).toEqual([expect.objectContaining({ url: "/local", reachable: false })]);
    expect(facts.unknown).toEqual([expect.objectContaining({ ruleIds: ["HTTP-007", "HTTP-008"], reachable: true })]);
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
    const owner = { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "workspace-api" };
    const application = {
      ...app(),
      units: [{ id: "orders", path: "apps/api/src/modules/orders", owner }],
      architecture: { ...app().architecture, modules: { orders: { portsAndAdapters: false } } },
      roles: { domain: "domain", application: "application", infrastructure: "infrastructure", composition: "composition", presentation: "presentation" },
    };

    const facts = collect(root, [assembly, plugin], application);

    expect(facts.routes).toEqual([expect.objectContaining({ path: plugin, owner })]);
  });
});
