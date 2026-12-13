/*
 * @scenario-id monoatlas-analyzer-workspace-fastify-analysis
 * @targets package:analyzer
 * @scenario collects real route facts and checks declared request and response schemas
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: collects real route facts and checks declared request and response schemas
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createServerArchitecture, getDisabledHttpRuntimeOptions, getRepositoryModelReference, resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { runWorkspaceServerAnalysis } from "../../../src/features/analysis/composition/workspace-server-analysis.js";
import { TYPE_LOCALITY_RULE_IDS } from "../../../src/features/analysis/composition/workspace-type-locality.js";

type AnalysisInput = Parameters<typeof runWorkspaceServerAnalysis>[0];
type Fastify = NonNullable<ReturnType<typeof createServerArchitecture>["fastify"]>;
type Route = Fastify["routes"][number];
interface Source { file: string; source: string }
type RouteSource = Source & Pick<Route, "method" | "url"> & Partial<Route>;
type Application = {
  id: string;
  root: string;
  portsAndAdapters?: boolean;
  assemblySource?: string;
  additionalSources?: Source[];
  httpOptions?: Partial<Fastify["options"]>;
} & ({ routeSources: RouteSource[]; routeSource?: never } | { routeSource: string; routeSources?: never });
interface Options {
  apps?: Application[];
  controls?: Record<string, Record<string, { enabled?: boolean; exceptions?: string[]; severity?: "warning" | "error" }>>;
  registration?: Fastify["registration"];
  knipEntries?: string[];
  command?: AnalysisInput["command"];
  eslintArgs?: string[];
}
type Edge = AnalysisInput["graph"]["edges"][number] & { sourceTarget: string; kind: string; line: number; column: number };
type FileFact = AnalysisInput["inventory"]["files"][number] & { owner: { unitId?: string } };

const activeRoots = new Set<string>();

function makeWorkspace({ apps = [{ id: "api", root: "services/api", routeSource:
  'import type { FastifyInstance } from "fastify";\nexport default async function routes(app: FastifyInstance) { app.post("/orders/:id", async (request, reply) => reply.send({ ok: true })); }\n' }],
  controls = {}, registration = "explicit", knipEntries = [], command = "repo", eslintArgs = [] }: Options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-fastify-analysis-"));
  activeRoots.add(root);
  const servers = apps.map(({ id, root: appRoot }) => ({ id, workspaceId: id, root: appRoot, units: ["orders"] }));
  const config = repositoryModelConfig({ apps: [], servers, packages: [], unmanaged: [] });
  const inventoryFiles: FileFact[] = [];
  const edges: Edge[] = [];

  for (const app of apps) {
    const { id, root: appRoot } = app;
    const moduleFile = `${appRoot}/src/modules/orders/register-http.ts`;
    const assemblyFile = `${appRoot}/src/app/assembly/index.ts`;
    const moduleImport = "../../modules/orders/register-http.js";
    const routeFixtures: RouteSource[] = app.routeSources === undefined ? [{ file: "src/modules/orders/presentation/routes.ts", source: app.routeSource,
      kind: "business", method: "POST", url: "/orders/:id" }] : app.routeSources;
    const routeContracts = routeFixtures.map(({ file, kind = "business", method, url, body = true, query = true,
      success = [{ status: 200, contentType: "application/json" }], errors = [{ status: 400, contentType: "application/json" }] }) =>
      ({ kind, file, method, url, body, query, success, errors }));
    const contract: Fastify = {
      version: 1,
      registration,
      entry: { file: "src/app/assembly/index.ts", export: "buildApp" },
      options: { ...getDisabledHttpRuntimeOptions(), ...app.httpOptions },
      modules: { orders: "src/modules/orders/register-http.ts" },
      autoloadEntries: registration === "autoload" ? ["src/modules/orders/register-http.ts"] : [],
      routes: routeContracts,
    };
    Object.assign(config.applications[id], { architecture: {
      ...createServerArchitecture({ units: ["orders"], portsAndAdapters: app.portsAndAdapters ?? false }), fastify: contract,
    } });
    config.applications[id].rules = Object.fromEntries(Object.entries(controls[id] ?? {}).map(([ruleId, control]) =>
      [ruleId, { enabled: true, severity: "error", exceptions: [], options: {}, ...control }]));

    const moduleImports = routeFixtures.map(({ file }, index) => {
      const relativeFile = file.replace(/^src\/modules\/orders\//, "").replace(/\.(?:ts|js|mts|mjs)$/, ".js");
      return { name: `routes${index}`, specifier: `./${relativeFile}` };
    });
    const moduleSource = `${moduleImports.map(({ name, specifier }) => `import ${name} from "${specifier}";`).join("\n")}\n` +
      `export default async function registerOrders(app) { ${moduleImports.map(({ name }) => `app.register(${name});`).join(" ")} }\n`;
    const sources = new Map([
      [moduleFile, moduleSource],
      ...routeFixtures.map(({ file, source }) => [`${appRoot}/${file}`, source] as const),
      ...(app.additionalSources ?? []).map(({ file, source }) => [`${appRoot}/${file}`, source] as const),
      [assemblyFile, app.assemblySource ?? `import Fastify from "fastify";\nimport routes from "${moduleImport}";\nexport function buildApp() { const app = Fastify(); app.register(routes); return app; }\n`],
    ]);
    for (const [file, source] of sources) {
      const absolute = path.join(root, file);
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(absolute, source);
      inventoryFiles.push({ path: file, workspaceId: id,
        owner: file === assemblyFile
          ? { kind: "application", applicationId: id, workspaceId: id }
          : { kind: "business-unit", applicationId: id, unitId: "orders", workspaceId: id } });
    }
    edges.push({ path: assemblyFile, specifier: moduleImport, sourceTarget: moduleFile, target: moduleFile,
      status: "resolved", kind: "value", runtime: "value", line: 2, column: 1 });
    for (const [index, { file }] of routeFixtures.entries()) {
      const routeFile = `${appRoot}/${file}`;
      const specifier = moduleImports[index].specifier;
      edges.push({ path: moduleFile, specifier, sourceTarget: routeFile, target: routeFile,
        status: "resolved", kind: "value", runtime: "value", line: index + 1, column: 1 });
    }
  }

  if (registration === "autoload") {
    config.tooling.tools.knip = { ...config.tooling.tools.knip, enabled: true, config: "knip.json" };
    const workspaces = Object.fromEntries(apps.map(({ id, root: appRoot }) => [appRoot, {
      entry: knipEntries.includes(id) ? ["src/modules/orders/register-http.ts"] : [],
    }]));
    fs.writeFileSync(path.join(root, "knip.json"), JSON.stringify({ workspaces }));
  }

  const model = resolveRepositoryModel(config);
  const run = (selectedCommand = command, selectedArgs = eslintArgs) => runWorkspaceServerAnalysis({
    root, config: { model, tooling: config.tooling }, inventory: { nodes: [], excluded: [], issues: [], files: inventoryFiles },
    graph: { nodes: [], errors: [], prerequisites: [], edges, unknown: [] }, command: selectedCommand, eslintArgs: selectedArgs,
  });
  return { root, config, model, run };
}

afterEach(() => {
  for (const root of activeRoots) fs.rmSync(root, { recursive: true, force: true });
  activeRoots.clear();
});

describe("workspace Fastify analysis", () => {
  it("collects real route facts and checks declared request and response schemas", () => {
    const workspace = makeWorkspace();
    const result = workspace.run();
    const routeRules = result.diagnostics.map(({ ruleId }) => ruleId);
    expect(routeRules).toEqual(expect.arrayContaining(["HTTP-002", "HTTP-003", "HTTP-004", "HTTP-005", "HTTP-006"]));
    expect(result.execution.find(({ ruleId }) => ruleId === "HTTP-002")).toMatchObject({ status: "completed" });
    expect(result.server.applications[0].fastify?.routes).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "services/api/src/modules/orders/presentation/routes.ts", method: "POST", url: "/orders/:id" }),
    ]));

    const disabled = makeWorkspace({ controls: { api: { "HTTP-002": { enabled: false } } } }).run();
    expect(disabled.diagnostics.some(({ ruleId }) => ruleId === "HTTP-002")).toBe(false);
    expect(disabled.diagnostics.some(({ ruleId }) => ruleId === "HTTP-003")).toBe(true);

    const warning = makeWorkspace({ controls: { api: { "HTTP-002": { severity: "warning" } } } }).run();
    expect(warning.diagnostics.find(({ ruleId }) => ruleId === "HTTP-002")?.severity).toBe("warning");

    const excepted = makeWorkspace({ controls: { api: { "HTTP-002": {
      exceptions: ["services/api/src/modules/orders/presentation/routes.ts"],
    } } } }).run();
    expect(excepted.diagnostics.some(({ ruleId }) => ruleId === "HTTP-002")).toBe(false);
    expect(excepted.diagnostics.some(({ ruleId }) => ruleId === "HTTP-003")).toBe(true);
  });

  it("checks no-content responses through the configured workspace provider", () => {
    const controls = { api: Object.fromEntries(TYPE_LOCALITY_RULE_IDS.map((id) => [id, { enabled: false }])) };
    const workspace = makeWorkspace({ controls, apps: [{ id: "api", root: "services/api", routeSources: [{
      file: "src/modules/orders/presentation/routes.ts",
      method: "GET", url: "/orders", body: false, query: false,
      success: [{ status: 304, contentType: null }], errors: [{ status: 416, contentType: null }],
      source: `import type { FastifyInstance } from "fastify";
        export default async function routes(app: FastifyInstance) {
          app.get("/orders", { schema: { response: { 304: { type: "null" }, 416: { type: "null" } } } },
            async (_request, reply) => reply.code(304).send());
        }`,
    }] }] });
    const result = workspace.run();

    expect(result.errors).toEqual([]);
    expect(result.diagnostics.filter(({ ruleId }) => ["HTTP-005", "HTTP-006"].includes(ruleId))).toEqual([]);
    expect(result.execution).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "HTTP-005", status: "completed" }),
      expect.objectContaining({ ruleId: "HTTP-006", status: "completed" }),
    ]));
  });

  it("scopes file-only composition uncertainty away from unrelated HTTP execution evidence", () => {
    const workspace = makeWorkspace({ apps: [{ id: "api", root: "services/api", portsAndAdapters: true,
      routeSource: 'import type { FastifyInstance } from "fastify";\nexport default async function routes(app: FastifyInstance) { app.post("/orders/:id", async (request, reply) => reply.send({ ok: true })); }\n',
      additionalSources: [
        { file: "src/modules/orders/application/ports/order-port.ts", source: "export interface OrderPort { load(): string }\n" },
        { file: "src/modules/orders/application/place-order.ts", source:
          'import type { OrderPort } from "./ports/order-port.js";\nexport function placeOrder(dependencies: { order: OrderPort }) { return dependencies.order.load(); }\n' },
        { file: "src/modules/orders/composition/index.ts", source:
          'import { placeOrder } from "../application/place-order.js";\nexport function register(runtime: object) { return placeOrder({ ...runtime }); }\n' },
      ],
    }] });

    const result = workspace.run();
    expect(result.server.portsAndAdapters.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({
        file: "services/api/src/modules/orders/composition/index.ts",
        reason: "unsupported-or-dynamic-composition-binding",
      }),
    ]));
    for (const ruleId of ["HTTP-001", "HTTP-003", "HTTP-005", "HTTP-006", "HTTP-007"]) {
      expect(result.execution.find(({ ruleId: actual }) => actual === ruleId)).toMatchObject({ status: "completed" });
    }
  });

  it("keeps dynamic schema uncertainty attributed to its rule and reports parse failures as failed execution", () => {
    const dynamic = makeWorkspace({ apps: [{ id: "api", root: "services/api", routeSource:
      'import type { FastifyInstance } from "fastify";\nconst routeSchema = getSchema();\nexport default async function routes(app: FastifyInstance) { app.post("/orders/:id", { schema: routeSchema }, async (request, reply) => reply.send({})); }\n' }] });
    const uncertain = dynamic.run();
    expect(uncertain.diagnostics.some(({ ruleId }) => ruleId === "HTTP-002")).toBe(false);
    expect(uncertain.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({ reason: expect.stringContaining("dynamic"), ruleIds: expect.arrayContaining(["HTTP-002"]) }),
    ]));
    expect(uncertain.execution.find(({ ruleId }) => ruleId === "HTTP-002")?.status).toBe("unknown");

    const broken = makeWorkspace({ apps: [{ id: "api", root: "services/api", routeSource: 'app.post("/orders/:id", {' }] });
    const failed = broken.run();
    expect(failed.errors.length).toBeGreaterThan(0);
    expect(failed.execution.find(({ ruleId }) => ruleId === "HTTP-002")?.status).toBe("failed");
  });

  it("distinguishes command selection from missing Fastify activation", () => {
    const selectedAway = makeWorkspace().run("lint", ["--eslint-only"]);
    expect(selectedAway.diagnostics).toEqual([]);
    expect(selectedAway.execution.filter(({ ruleId }) => ruleId?.startsWith("HTTP-")).every(({ status }) => status === "not-selected")).toBe(true);

    const withoutContract = makeWorkspace();
    delete withoutContract.config.applications.api.architecture.fastify;
    const model = resolveRepositoryModel(withoutContract.config);
    const owner = { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" };
    const absent = runWorkspaceServerAnalysis({ root: withoutContract.root, config: { model, tooling: withoutContract.config.tooling },
      inventory: { nodes: [], excluded: [], issues: [], files: [{ path: "services/api/src/modules/orders/presentation/routes.ts", workspaceId: "api",
        owner }] },
      graph: { nodes: [], errors: [], prerequisites: [], edges: [], unknown: [] }, command: "repo" });
    expect(absent.execution.filter(({ ruleId }) => /^(?:HTTP|SERVER)-/.test(ruleId ?? "") || ruleId === "TOOLING-010"))
      .toMatchObject([{ ruleId: "HTTP-009", status: "completed" }]);
    expect(absent.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "HTTP-009",
      location: expect.objectContaining({ file: "services/api/src/modules/orders/presentation/routes.ts" }) }));
  });

  it("keeps matching unit IDs and different limiter declarations isolated across server applications", () => {
    const assemblySource = 'import Fastify from "fastify";\nimport rateLimit from "@fastify/rate-limit";\n' +
      'import routes from "../../modules/orders/register-http.js";\n' +
      'export function buildApp() { const app = Fastify(); app.register(rateLimit, { max: 4, timeWindow: 1000 }); app.register(routes); return app; }\n';
    const workspace = makeWorkspace({ apps: [
      { id: "api", root: "services/api", assemblySource, httpOptions: { rateLimit: { max: 4, timeWindowMs: 1000 } }, routeSource:
        'import type { FastifyInstance } from "fastify";\nexport default async function routes(app: FastifyInstance) { app.post("/orders/:id", (request, reply) => reply.send({})); }\n' },
      { id: "worker", root: "services/worker", assemblySource, httpOptions: { rateLimit: { max: 8, timeWindowMs: 1000 } }, routeSource:
        'import type { FastifyInstance } from "fastify";\nexport default async function routes(app: FastifyInstance) { app.post("/orders/:id", (request, reply) => reply.send({})); }\n' },
    ] });
    const result = workspace.run();
    const applications = result.server.applications;
    expect(applications).toHaveLength(2);
    expect(applications.find(({ id }) => id === "api")?.fastify?.routes?.map(({ path: file }) => file))
      .toEqual(["services/api/src/modules/orders/presentation/routes.ts"]);
    expect(applications.find(({ id }) => id === "worker")?.fastify?.routes?.map(({ path: file }) => file))
      .toEqual(["services/worker/src/modules/orders/presentation/routes.ts"]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "HTTP-002").map(({ location }) => location?.file).sort())
      .toEqual(["services/api/src/modules/orders/presentation/routes.ts", "services/worker/src/modules/orders/presentation/routes.ts"]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "HTTP-014").map(({ location }) => location?.file))
      .toEqual(["services/worker/src/app/assembly/index.ts"]);
    const limiterExecutions = result.execution.filter(({ ruleId }) => ruleId === "HTTP-014");
    expect(limiterExecutions.map(({ owner }) => owner.applicationId).sort()).toEqual(["api", "worker"]);
    expect(new Set(limiterExecutions.map(({ ruleApplicationId }) => ruleApplicationId)).size).toBe(2);
  });

  it("checks declared autoload discovery against explicit Knip workspace entries", () => {
    const missing = makeWorkspace({ registration: "autoload" }).run();
    expect(missing.diagnostics.some(({ ruleId }) => ruleId === "TOOLING-010")).toBe(true);

    const included = makeWorkspace({ registration: "autoload", knipEntries: ["api"] }).run();
    expect(included.diagnostics.some(({ ruleId }) => ruleId === "TOOLING-010")).toBe(false);
    expect(included.execution.find(({ ruleId }) => ruleId === "TOOLING-010")?.status).toBe("completed");
  });

  it("does not count module wiring in an unselected dead assembly function", () => {
    const workspace = makeWorkspace({ apps: [{ id: "api", root: "services/api",
      assemblySource: 'import Fastify from "fastify";\nimport routes from "../../modules/orders/index.js";\n' +
        'export function buildApp() { return Fastify(); }\n' +
        'function unusedServer() { const app = Fastify(); app.register(routes); return app; }\n',
      routeSource: 'import type { FastifyInstance } from "fastify";\nexport default async function routes(app: FastifyInstance) { app.post("/orders/:id", async (request, reply) => reply.send({})); }\n',
    }] });
    expect(workspace.run().diagnostics.some(({ ruleId }) => ruleId === "HTTP-008")).toBe(true);
  });

  it("does not let an excepted unknown route make active known route evidence unknown", () => {
    const dynamicPath = "services/api/src/modules/orders/presentation/dynamic-routes.ts";
    const knownPath = "services/api/src/modules/orders/presentation/known-routes.ts";
    const workspace = makeWorkspace({
      apps: [{ id: "api", root: "services/api", routeSources: [
        { file: "src/modules/orders/presentation/dynamic-routes.ts", method: "POST", url: "/orders/:id",
          source: 'import type { FastifyInstance } from "fastify";\nconst schema = getSchema();\n' +
            'export default async function dynamicRoutes(app: FastifyInstance) { app.post("/orders/:id", { schema }, async () => ({})); }\n' },
        { file: "src/modules/orders/presentation/known-routes.ts", method: "PUT", url: "/orders/:id/status",
          source: 'import type { FastifyInstance } from "fastify";\n' +
            'export default async function knownRoutes(app: FastifyInstance) { app.put("/orders/:id/status", async () => ({})); }\n' },
      ] }],
      controls: { api: { "HTTP-002": { exceptions: [dynamicPath] } } },
    });
    const activeContracts = getRepositoryModelReference(workspace.config).applications[0].ruleApplications
      .filter(({ ruleId }) => ruleId === "HTTP-002");
    expect(activeContracts.map(({ target }) => target.paths), JSON.stringify(activeContracts)).toEqual(
      [[dynamicPath], [knownPath]]);
    const result = workspace.run();
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "HTTP-002").map(({ location }) => location?.file))
      .toEqual([knownPath]);
    const bodyExecutions = result.execution.filter(({ ruleId }) => ruleId === "HTTP-002");
    expect(bodyExecutions.find(({ scope }) => scope.paths.includes(dynamicPath))?.status).toBe("excepted");
    expect(bodyExecutions.find(({ scope }) => scope.paths.includes(knownPath))?.status).toBe("completed");
  });
});
