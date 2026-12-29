import ts from "typescript";
import { describe, expect, it } from "vitest";

import { fastifySeedRoutes } from "#src/features/architecture/domain/fastify-config.js";
import { authorOwnerArchitecture, projectOwnerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { createSystemSeedDesign, projectSystemSeedDesign } from "#src/features/architecture/domain/system-seed.js";
import { createSystemRuntime } from "#src/features/seed/infrastructure/generation/system-runtime.js";
import { createSystemServerRuntime } from "#src/features/seed/infrastructure/generation/system-server-runtime.js";
import { objectAt, parseFixtureJson } from "#tests/support/fixture-json.js";

type TestCallback = ts.FunctionExpression | ts.ArrowFunction;
interface Overrides {
  integrations?: Partial<Record<"cors" | "auth" | "logger" | "headers" | "multipart" | "rateLimit" | "openapi", boolean>>;
  http?: "proxy" | "cors";
  persistence?: "memory" | "postgres";
  exposeOpenApi?: boolean;
  exposeHeadRoutes?: boolean;
}

function design(overrides: Overrides = {}) {
  const base = createSystemSeedDesign();
  const projected = projectOwnerArchitecture("node-server", base.applications.api.architecture).architecture;
  const apiArchitecture = { ...projected, fastify: { ...projected.fastify! } };
  const clientProjection = projectOwnerArchitecture("react-client", base.applications.client.architecture);
  const options = { ...apiArchitecture.fastify.options };
  const integrations = overrides.integrations ?? {};
  options.openapiExport = integrations.openapi ? { artifact: "openapi.json" } : null;
  options.jwt = integrations.auth ? { secretEnv: "JWT_SECRET" } : null;
  options.cors = integrations.cors || overrides.http === "cors"
    ? { origin: { env: "CORS_ORIGIN" }, credentials: false, rejectInvalidOrigin: true } : null;
  options.rateLimit = integrations.rateLimit ? { max: 100, timeWindowMs: 60_000 } : null;
  options.helmet = integrations.headers ?? false;
  options.multipart = integrations.multipart
    ? { fileSize: 1_048_576, files: 1, fields: 10, parts: 11, fieldSize: 16_384, fieldNameSize: 100, throwFileSizeLimit: true }
    : null;
  if (overrides.exposeOpenApi) options.openapiPublication = { route: "/openapi.json" };
  const modules = { ...apiArchitecture.modules, notes: { ...apiArchitecture.modules.notes, storage: overrides.persistence ?? "memory" } };
  const logging = integrations.logger ? { requests: true, redact: ["*.token", "*.secret"] } : undefined;
  apiArchitecture.modules = modules;
  apiArchitecture.fastify = { ...apiArchitecture.fastify, options };
  if (options.openapiPublication) {
    apiArchitecture.fastify.routes = fastifySeedRoutes([...apiArchitecture.fastify.routes.filter(({ method }) => method !== "HEAD"), {
      file: "src/app/assembly/build-app.ts", kind: "technical", method: "GET", url: options.openapiPublication.route,
      body: false, query: false, success: [], errors: [],
    }], overrides.exposeHeadRoutes ?? true);
  }
  return {
    apiVersion: "monoatlas.system-seed-design/v3",
    applications: {
      api: { architecture: authorOwnerArchitecture("node-server", { ...apiArchitecture, ...(logging ? { logging } : {}) }) },
      client: { architecture: authorOwnerArchitecture("react-client", clientProjection.architecture,
        { api: "api", mode: overrides.http ?? "proxy" }) },
    },
    exposeHeadRoutes: overrides.exposeHeadRoutes ?? true,
  };
}

function render(value = design()) {
  const result = createSystemServerRuntime(projectSystemSeedDesign(value));
  const files = new Map(result.entries.map(({ path, content }) => [path, content]));
  return { ...result, files };
}

function renderSystem(overrides: Overrides = {}, architecture = createServerArchitecture({ units: ["notes"], portsAndAdapters: true })) {
  return createSystemRuntime(projectSystemSeedDesign(design(overrides)), architecture);
}

describe("system contract seed", () => {
  it("keeps public schema exports and puts derived public types in a dedicated file", () => {
    const files = new Map(renderSystem().entries.map(({ path, content }) => [path, content]));
    const schema = files.get("packages/contracts/src/v1.ts")!;
    const types = files.get("packages/contracts/src/v1.types.ts")!;
    expect(schema).toContain("export const createNoteBodySchema = {");
    expect(schema).toContain('export type { CreateNoteBody, NoteDto, NotesResponse, ErrorDto } from "./v1.types.js";');
    expect(types).toContain('from "./v1.js";');
    for (const name of ["CreateNoteBody", "NoteDto", "NotesResponse", "ErrorDto"]) {
      expect(types).toContain(`export type ${name} = FromSchema<`);
      expect(schema).not.toContain(`export type ${name} =`);
    }
  });
});

describe("system server runtime renderer", () => {
  it("uses the configured root public module entry throughout generated server wiring", () => {
    const architecture = createServerArchitecture({ units: ["notes"], entries: { public: "module-api.ts" } });
    const runtime = createSystemRuntime(projectSystemSeedDesign(design()), architecture);
    const files = new Map(runtime.entries.map(({ path, content }) => [path, content]));
    const config = parseFixtureJson(files.get(".monoatlas/config.yaml")!);

    expect(files.has("apps/api/src/modules/notes/module-api.ts")).toBe(true);
    expect(files.has("apps/api/src/modules/notes/index.ts")).toBe(false);
    expect(files.get("apps/api/src/app/assembly/build-app.ts")).toContain("../../modules/notes/register-http.ts");
    expect(files.get("apps/api/tests/support/notes-repository-contract.ts")).toContain("../../src/modules/notes/module-api.ts");
    expect(files.has("apps/api/src/modules/notes/register-http.ts")).toBe(true);
    expect(files.has("apps/api/src/scripts/export-openapi.ts")).toBe(false);
    expect(objectAt(config, "applications", "api", "architecture", "extensions", "http", "modules").notes).toBe("src/modules/notes/register-http.ts");
    expect(objectAt(config, "applications", "api", "architecture", "modules", "notes", "decisions")["ports-and-adapters-layout"]).toBe("flat");
  });

  it("keeps system memory and postgres adapters and their contracts in the directional out folders", () => {
    const architecture = createServerArchitecture({ units: ["notes"], modules: {
      notes: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" },
    } });
    const memory = renderSystem({}, architecture);
    const memoryFiles = new Map(memory.entries.map(({ path, content }) => [path, content]));

    expect(memoryFiles.has("apps/api/src/modules/notes/application/ports/out/notes-repository-port.ts")).toBe(true);
    expect(memoryFiles.has("apps/api/src/modules/notes/infrastructure/adapters/out/in-memory-notes-repository-adapter.ts")).toBe(true);
    expect(memoryFiles.get("apps/api/src/modules/notes/infrastructure/adapters/out/in-memory-notes-repository-adapter.ts"))
      .toContain("../../../application/ports/out/notes-repository-port.types.ts");
    expect(memoryFiles.get(".monoatlas/config.yaml")).toContain('"ports-and-adapters-layout": "directional"');

    const postgres = renderSystem({ persistence: "postgres" }, architecture);
    expect(postgres.entries.some(({ path }) => path === "apps/api/src/modules/notes/infrastructure/adapters/out/postgres-notes-repository-adapter.ts")).toBe(true);
  });

  it("places shared types in dedicated type files and keeps local options private", () => {
    const output = render();
    const files = output.files;

    expect(files.get("apps/api/src/modules/notes/domain/note.types.ts")).toContain("export interface Note {");
    expect(files.get("apps/api/src/modules/notes/application/ports/notes-repository-port.types.ts")).toMatch(
      /export interface CreateNoteRecord[\s\S]*export interface CreateNoteResult[\s\S]*export interface NotesRepository/,
    );
    expect(files.get("apps/api/src/modules/notes/application/use-cases/create-note.types.ts")).toContain("export interface CreateNoteCommand {");
    expect(files.get("apps/api/src/modules/notes/notes-module.types.ts")).toContain("export interface NotesModuleOptions {");
    expect(files.get("apps/api/src/modules/notes/index.ts")).toContain('from "./application/ports/notes-repository-port.types.ts"');
    expect(files.get("apps/api/src/modules/notes/index.ts")).toContain('from "./domain/note.types.ts"');

    for (const [filename, typeName] of [
      ["apps/api/src/app/assembly/build-app.ts", "AppOptions"],
      ["apps/api/src/app/bootstrap/main.ts", "RuntimeConfig"],
      ["apps/api/src/app/plugins/health.ts", "HealthPluginOptions"],
      ["apps/api/src/modules/notes/presentation/http/notes-routes.ts", "NotesRoutesOptions"],
      ["apps/api/src/modules/notes/infrastructure/adapters/in-memory-notes-repository-adapter.ts", "MemoryNotesRepositoryOptions"],
    ]) {
      expect(files.get(filename), filename).toContain(`interface ${typeName} {`);
      expect(files.get(filename), filename).not.toContain(`export interface ${typeName} {`);
    }
    expect(files.get("apps/api/src/modules/notes/application/ports/notes-repository-port.ts")).not.toMatch(/export interface (CreateNoteRecord|CreateNoteResult|NotesRepository)\b/);
    expect(files.get("apps/api/src/modules/notes/application/use-cases/create-note.ts")).not.toContain("export interface CreateNoteCommand");

    const postgres = render(design({ persistence: "postgres" }));
    expect(postgres.files.get("apps/api/src/modules/notes/infrastructure/adapters/postgres-notes-repository-adapter.ts"))
      .not.toContain("export interface PostgresNotesRepositoryOptions");
  });

  it("renders the memory API through public module boundaries and pins base dependencies", () => {
    const output = render();

    expect(output.dependencies).toMatchObject({
      fastify: "5.12.7",
      "@example/contracts": "*",
      "@example/core": "*",
    });
    expect(output.dependencies.pg).toBeUndefined();
    expect(output.entries.map(({ path }) => path)).toContain("apps/api/src/app/assembly/build-app.ts");
    expect(output.entries.map(({ path }) => path)).toContain("apps/api/src/app/assembly/fastify.types.d.ts");
    expect(output.files.get("apps/api/src/app/assembly/build-app.ts")).not.toContain("fastify.types.ts");
    expect(output.files.get("apps/api/src/app/assembly/fastify.types.d.ts")).toContain('declare module "fastify"');
    expect(output.files.get("apps/api/src/modules/notes/index.ts")).not.toContain("createMemoryNotesRepository");
    expect(output.files.get("apps/api/src/modules/notes/index.ts")).not.toContain("./infrastructure/adapters/");
    expect(output.files.get("apps/api/src/modules/notes/composition/fastify-plugin.ts")).toContain(
      'const repository = options.repository ?? createMemoryNotesRepository();',
    );
    expect(output.files.get("apps/api/src/modules/notes/composition/fastify-plugin.ts")).toContain(
      'app.addHook("onClose", async () => repository.close());',
    );
    expect(output.files.get("apps/api/src/app/assembly/build-app.ts")).not.toContain("createMemoryNotesRepository");
    expect(output.files.get("apps/api/src/app/assembly/build-app.ts")).toContain(
      'from "../../modules/notes/index.ts"',
    );
    expect(output.files.get("apps/api/src/app/plugins/health.ts")).toContain(
      "await Promise.all(options.readinessChecks.map((check) => check()));",
    );
    expect(output.files.get("apps/api/src/modules/notes/domain/note.ts")).not.toContain("statusCode");
    expect(output.files.get("apps/api/src/app/assembly/build-app.ts")).not.toContain("@fastify/jwt");
    const notesTests = output.files.get("apps/api/tests/src/modules/notes/notes-api.integration.test.ts")!;
    const repositoryContract = output.files.get("apps/api/tests/support/notes-repository-contract.ts")!;
    expect(notesTests).toContain("registerNotesRepositoryContract");
    expect(repositoryContract).toContain("interface RepositoryFactoryOptions {");
    expect(repositoryContract).toContain("export type NotesRepositoryFactory = (options?: RepositoryFactoryOptions) => NotesRepository;");
    expect(repositoryContract).toContain("test(`${name}: creates notes and isolates tenant lists`");
    expect(repositoryContract).toContain("assert.equal(created.replayed, false);");
    expect(repositoryContract).toContain("assert.equal(created.note.title, \"First note\");");
    expect(repositoryContract).toContain("assert.ok(created.note.createdAt instanceof Date);");
    expect(repositoryContract).toContain("assert.deepEqual(await repository.listByTenant(secondTenant, new AbortController().signal), []);");
    expect(notesTests).toContain("@scenario-id system-server-notes-api");
    expect(notesTests).toContain("@targets application:api#unit:notes#responsibility:src/modules/notes");
    expect(notesTests).toContain('from "../../../../src/app/assembly/build-app.ts"');
    expect(output.files.get("apps/api/src/modules/notes/infrastructure/adapters/in-memory-notes-repository-adapter.ts")).toContain("withKeyLock");
    expect(output.files.get("apps/api/src/modules/notes/infrastructure/adapters/in-memory-notes-repository-adapter.ts")).toContain("IdempotencyConflictError");
    const routes = output.files.get("apps/api/src/modules/notes/presentation/http/notes-routes.ts")!;
    expect(routes).toContain('reply.raw.once("close", onResponseClose)');
    expect(routes).toContain("if (!reply.raw.writableEnded) controller.abort");
    expect(routes).toContain("200: notesResponseSchema");
    expect(routes).toContain("503: errorSchema");
    expect(routes).toContain("body: createNoteBodySchema");
    expect(routes).not.toContain("schema: listSchema");
    expect(routes).not.toContain("...errorResponses");
    expect(output.files.get("apps/api/tests/src/modules/notes/notes-api.integration.test.ts")).toContain(
      "aborts in-flight writes when a client disconnects after its body is received",
    );
  });

  it("keeps assertions inside every generated Node test callback and closes each app", () => {
    const output = render(design({
      http: "cors",
      integrations: {
        auth: true,
        cors: true,
        rateLimit: true,
        headers: true,
        multipart: true,
        openapi: true,
        logger: true,
      },
    }));
    const notesTests = output.files.get("apps/api/tests/src/modules/notes/notes-api.integration.test.ts")!;
    const parsed = ts.createSourceFile("notes-api.integration.test.ts", notesTests, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const testCallbacks: TestCallback[] = [];
    const findTests = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "test" &&
          node.arguments[1] &&
          (ts.isArrowFunction(node.arguments[1]) || ts.isFunctionExpression(node.arguments[1]))) {
        testCallbacks.push(node.arguments[1]);
      }
      ts.forEachChild(node, findTests);
    };
    const containsAssertion = (callback: TestCallback) => {
      let found = false;
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
            ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "assert") found = true;
        ts.forEachChild(node, visit);
      };
      visit(callback.body);
      return found;
    };
    findTests(parsed);

    expect(notesTests).not.toContain("withApp(");
    expect(testCallbacks.every(containsAssertion)).toBe(true);
    const callbackText = (callback: TestCallback) => notesTests.slice(callback.pos, callback.end);
    expect(testCallbacks.filter((callback: TestCallback) => callbackText(callback).includes("buildApp("))
      .every((callback: TestCallback) => callbackText(callback).includes("await app.close();"))).toBe(true);
    for (const title of ["rejects notes access without a bearer identity", "applies the configured CORS policy to requests and preflight",
      "adds baseline security response headers", "exports OpenAPI from registered route schemas and keeps automatic HEAD behavior explicit", "registers bounded multipart parsing",
      "enforces the declared request budget", "registers health and notes routes with shared DTOs and stable errors"]) {
      expect(notesTests).toContain(`test("${title}`);
    }
  });

  it("renders PostgreSQL migrations and a required separate durable contract suite", () => {
    const output = render(design({ persistence: "postgres" }));

    expect(output.dependencies.pg).toBe("8.23.1");
    expect(output.devDependencies["@types/pg"]).toBe("8.23.1");
    expect(output.entries.map(({ path }) => path)).toContain("apps/api/migrations/001-notes.sql");
    expect(output.entries.map(({ path }) => path)).toContain("apps/api/tests/src/modules/notes/postgres-repository.integration.test.ts");
    const migration = output.files.get("apps/api/scripts/migrate.ts")!;
    expect(migration).toContain('import { Pool, type PoolClient } from "pg"');
    expect(migration).toContain("let client: PoolClient | undefined;");
    expect(migration).toContain("connectionTimeoutMillis: 1500");
    expect(migration).not.toContain("ReturnType<typeof pool.connect>");
    const postgresTests = output.files.get("apps/api/tests/src/modules/notes/postgres-repository.integration.test.ts")!;
    expect(postgresTests).toContain("DATABASE_URL is required");
    expect(postgresTests).toContain("@scenario-id system-server-postgres-repository");
    expect(postgresTests).toContain("@targets application:api#unit:notes#responsibility:src/modules/notes");
    expect(output.files.get("apps/api/src/modules/notes/infrastructure/adapters/postgres-notes-repository-adapter.ts")).toContain("statement_timeout: 5000");
    expect(output.files.get("apps/api/src/modules/notes/infrastructure/adapters/postgres-notes-repository-adapter.ts")).toContain("lock_timeout: 1000");
    const postgresAdapter = output.files.get("apps/api/src/modules/notes/infrastructure/adapters/postgres-notes-repository-adapter.ts")!;
    expect(postgresAdapter).toContain('import { Client, Pool, Query,');
    expect(postgresAdapter).toContain("cancelClient.cancel(client, query)");
    expect(postgresAdapter).toContain('cancelClient.on("error", onClientError)');
    expect(postgresAdapter).toContain("await settleQueryWithin(pending)");
    expect(postgresAdapter).toContain("connection.stream.destroy()");
    expect(postgresAdapter).toContain('query(client, "BEGIN", [], options.connectionString, record.signal, destroyClient)');
    const cancelStart = postgresAdapter.indexOf("await cancelActiveQuery(client, activeQuery, connectionString)");
    const settleBeforeRelease = postgresAdapter.indexOf("await settleQueryWithin(pending)", cancelStart);
    const releaseAfterSettle = postgresAdapter.indexOf("destroyClient();", cancelStart);
    expect(cancelStart).toBeGreaterThanOrEqual(0);
    expect(releaseAfterSettle).toBeGreaterThan(settleBeforeRelease);
    expect(output.files.get("apps/api/src/modules/notes/infrastructure/adapters/postgres-notes-repository-adapter.ts")).toContain("pool.on(\"error\"");
    expect(output.files.get("apps/api/src/modules/notes/infrastructure/adapters/postgres-notes-repository-adapter.ts")).toContain(
      "void pending.then((lateClient) => lateClient.release(), () => undefined);\n        throw error;\n      }\n      throw new PersistenceUnavailableError();",
    );
    const composition = output.files.get("apps/api/src/modules/notes/composition/fastify-plugin.ts")!;
    expect(composition).toContain("return createPostgresNotesRepository({ connectionString: databaseUrl });");
    expect(composition).toContain('if (options.storage === "memory") return createMemoryNotesRepository();');
    expect(composition).toContain("options.registerReadinessCheck(() => repository.ready());");
    expect(output.files.get("apps/api/src/modules/notes/index.ts")).not.toMatch(/create(?:Memory|Postgres)NotesRepository/);
    expect(output.files.get("apps/api/src/app/assembly/build-app.ts")).not.toMatch(/create(?:Memory|Postgres)NotesRepository/);
    expect(output.files.get("apps/api/src/app/assembly/build-app.ts")).toContain("app.register(registerNotesModule, notesOptions)");
    expect(postgresTests).toContain('from "../../../../src/modules/notes/infrastructure/adapters/postgres-notes-repository-adapter.ts"');
    expect(output.files.get("apps/api/src/app/bootstrap/main.ts")).not.toContain("migrate");
  });

  it("points PostgreSQL scripts and Knip at the emitted integration-test entries", () => {
    const runtime = renderSystem({ persistence: "postgres", http: "cors", integrations: { cors: true } });
    const files = new Map(runtime.entries.map(({ path, content }) => [path, content]));
    const apiManifest = parseFixtureJson(files.get("apps/api/package.json")!);
    const apiBuildConfig = parseFixtureJson(files.get("apps/api/tsconfig.build.json")!);
    const knip = parseFixtureJson(files.get(".monoatlas/knip.json")!);
    const apiEntries = objectAt(knip, "workspaces", "apps/api").entry;

    expect(objectAt(apiManifest, "scripts").test).toBe(
      "npm run build && node --test tests/src/modules/notes/notes-api.integration.test.ts",
    );
    expect(objectAt(apiManifest, "scripts")["test:postgres"]).toBe(
      "npm run build && node --test tests/src/modules/notes/postgres-repository.integration.test.ts",
    );
    expect(apiBuildConfig.include).toEqual(["src/**/*.ts"]);
    expect(apiBuildConfig.exclude).toContain("tests");
    expect(files.has("apps/api/tests/src/modules/notes/postgres-repository.integration.test.ts")).toBe(true);
    expect(apiEntries).toContain("tests/src/modules/notes/notes-api.integration.test.ts");
    expect(apiEntries).toContain("tests/src/modules/notes/postgres-repository.integration.test.ts");
    expect(apiEntries).toContain("scripts/migrate.ts");
    expect(apiEntries).not.toContain("tests/postgres.contract.ts");
    expect(objectAt(apiManifest, "scripts")["test:postgres"]).not.toContain("postgres.contract");
  });

  it("renders PostgreSQL contract scenarios as native Node tests with visible assertions", () => {
    const output = render(design({ persistence: "postgres" }));
    const postgresTests = output.files.get("apps/api/tests/src/modules/notes/postgres-repository.integration.test.ts")!;
    const parsed = ts.createSourceFile("postgres-repository.integration.test.ts", postgresTests,
      ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const callbacks: TestCallback[] = [];
    const findTests = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "test" &&
          node.arguments[1] && (ts.isArrowFunction(node.arguments[1]) || ts.isFunctionExpression(node.arguments[1]))) {
        callbacks.push(node.arguments[1]);
      }
      ts.forEachChild(node, findTests);
    };
    const containsDirectAssertion = (callback: TestCallback) => {
      let found = false;
      const visit = (node: ts.Node) => {
        if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) return;
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
            ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "assert") found = true;
        ts.forEachChild(node, visit);
      };
      visit(callback.body);
      return found;
    };
    findTests(parsed);

    expect(ts.transpileModule(postgresTests, { reportDiagnostics: true }).diagnostics?.map(({ messageText }) => messageText)).toEqual([]);
    expect(callbacks).toHaveLength(6);
    expect(callbacks.every(containsDirectAssertion)).toBe(true);
    expect(postgresTests.match(/await repository\.close\(\);/g) ?? []).toHaveLength(6);
    expect(postgresTests).not.toContain("withRepository(");
    expect(postgresTests).not.toContain("registerNotesRepositoryContract(");
    for (const scenario of [
      "isolates records by tenant",
      "replays idempotent writes and rejects conflicting reuse",
      "serializes concurrent writes with the same idempotency key",
      "rolls back a failed pre-commit write",
      "rejects an already-aborted request without writing",
      "aborts an in-flight pre-commit operation and leaves no write",
    ]) {
      expect(postgresTests).toContain(`PostgreSQL ${scenario}`);
    }
  });

  it("generates executable Node TypeScript suites for the full-system demo", () => {
    const runtime = renderSystem();
    const suites = runtime.config.testingSystem!.suites;
    const byId = new Map(suites.map((suite) => [suite.id, suite]));
    const buildPackages = [{ argv: ["npm", "run", "build:packages"], cwd: ".", timeoutMs: 120_000 }];
    const files = new Map(runtime.entries.map(({ path, content }) => [path, content]));

    expect([...byId.keys()]).toEqual(["api-integration", "client-unit", "contracts-unit", "core-unit"]);
    expect(byId.get("api-integration")).toMatchObject({
      owner: "application:api",
      files: { include: ["apps/api/tests/src/modules/notes/notes-api.integration.test.ts"] },
      prerequisites: buildPackages,
    });
    expect(byId.get("client-unit")).toMatchObject({
      owner: "application:client",
      files: { include: ["apps/client/tests/src/**/*.unit.test.ts"] },
      prerequisites: [],
    });
    expect(byId.get("contracts-unit")).toMatchObject({
      owner: "package:contracts",
      files: { include: ["packages/contracts/tests/src/**/*.unit.test.ts"] },
      prerequisites: buildPackages,
    });
    expect(byId.get("core-unit")).toMatchObject({
      owner: "package:core",
      files: { include: ["packages/core/tests/src/**/*.unit.test.ts"] },
      prerequisites: buildPackages,
    });
    expect(runtime.config.testingSystem!.requirements).toMatchObject([{
      id: "NOTES-STORAGE-MEMORY", owner: "application:api", variants: ["default"],
    }]);
    expect(runtime.config.testingSystem!.gates[0].requiredSuites).toEqual([
      { suite: "api-integration", variants: ["default"] },
      { suite: "client-unit", variants: ["default"] },
      { suite: "contracts-unit", variants: ["default"] },
      { suite: "core-unit", variants: ["default"] },
    ]);

    const apiConfig = parseFixtureJson(files.get("apps/api/tsconfig.json")!);
    const clientConfig = parseFixtureJson(files.get("apps/client/tsconfig.json")!);
    const packageConfig = parseFixtureJson(files.get("packages/core/tsconfig.json")!);
    expect(clientConfig.compilerOptions).toMatchObject({ allowImportingTsExtensions: true, paths: { "#src/*": ["./src/*"] } });
    for (const compilerOptions of [apiConfig.compilerOptions, packageConfig.compilerOptions]) {
      expect(compilerOptions).toMatchObject({ allowImportingTsExtensions: true, rewriteRelativeImportExtensions: true });
    }
    expect(files.get("apps/api/src/app/assembly/build-app.ts")).toContain('from "../../modules/notes/index.ts"');
    expect(files.get("apps/api/tests/src/modules/notes/notes-api.integration.test.ts"))
      .toContain('from "../../../../src/app/assembly/build-app.ts"');
    expect(files.get("apps/client/tests/src/features/notes/infrastructure/api/notes-http.unit.test.ts"))
      .toContain('from "../../../../../../src/features/notes/infrastructure/api/notes-http.ts"');
    expect(files.get("packages/contracts/tests/src/v1.unit.test.ts")).toContain('from "@example/contracts/v1"');
    expect(files.get("packages/core/tests/src/index.unit.test.ts")).toContain('from "@example/core"');
  });

  it("resolves client imports in both Vite and native Node tests", () => {
    for (const auth of [false, true]) {
      const files = new Map(renderSystem({ integrations: { auth } }).entries.map(({ path, content }) => [path, content]));
      const manifest = parseFixtureJson(files.get("apps/client/package.json")!);
      expect(manifest.imports).toEqual({ "#src/*": "./src/*" });
      expect(files.get("apps/client/vite.config.ts")).toContain('"#src": fileURLToPath(new URL("./src", import.meta.url))');
      const view = files.get("apps/client/src/features/notes/ui/components/notes.tsx")!;
      expect(view).toContain('from "#src/features/notes/application/');
      expect(view.includes("function changeToken")).toBe(auth);
    }
  });

  it("typechecks package unit tests without adding them to public package builds", () => {
    const runtime = renderSystem();
    const files = new Map(runtime.entries.map(({ path, content }) => [path, content]));
    const packageTestProjects = ["packages/contracts/tsconfig.tests.json", "packages/core/tsconfig.tests.json"];

    expect(runtime.config.tooling).toMatchObject({
      typescript: { manifest: expect.arrayContaining(["packages/*/tests/**/*.ts"]) },
      tools: { typecheck: { projects: expect.arrayContaining(packageTestProjects) } },
    });

    for (const project of packageTestProjects) expect(objectAt(runtime.config.tooling, "typescript").projects).not.toContain(project);

    for (const name of ["contracts", "core"]) {
      const manifest = parseFixtureJson(files.get(`packages/${name}/package.json`)!);
      const buildConfig = parseFixtureJson(files.get(`packages/${name}/tsconfig.json`)!);
      const testConfig = parseFixtureJson(files.get(`packages/${name}/tsconfig.tests.json`)!);

      expect(objectAt(manifest, "scripts").typecheck).toBe("tsc -b && tsc --noEmit -p tsconfig.tests.json");
      expect(buildConfig.include).toEqual(["src/**/*.ts"]);
      expect(testConfig).toMatchObject({ extends: "./tsconfig.json",
        compilerOptions: { noEmit: true, rootDir: ".", composite: false, declaration: false },
        include: ["src/**/*.ts", "tests/**/*.ts"], exclude: ["dist", "node_modules"] });
    }

    expect(parseFixtureJson(files.get("packages/contracts/package.json")!).exports).toEqual({
      "./v1": { types: "./dist/v1.d.ts", import: "./dist/v1.js" },
    });
    expect(parseFixtureJson(files.get("packages/core/package.json")!).exports).toEqual({
      ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
    });
  });

  it("keeps PostgreSQL integration in its own required suite with an explicit database input", () => {
    const runtime = renderSystem({ persistence: "postgres" });
    const suites = new Map(runtime.config.testingSystem!.suites.map((suite) => [suite.id, suite]));

    expect(suites.get("api-integration")!.files.include).toEqual([
      "apps/api/tests/src/modules/notes/notes-api.integration.test.ts",
    ]);
    expect(suites.get("api-postgres-integration")).toMatchObject({
      owner: "application:api",
      files: { include: ["apps/api/tests/src/modules/notes/postgres-repository.integration.test.ts"] },
      prerequisites: [{ argv: ["npm", "run", "build:packages"], cwd: ".", timeoutMs: 120_000 }],
      environmentVariables: { DATABASE_URL: { classification: "secret", required: true } },
    });
    expect(runtime.config.testingSystem!.gates[0].requiredSuites).toContainEqual({
      suite: "api-postgres-integration", variants: ["default"],
    });
  });

  it("activates only selected optional plugins and their catalog dependencies", () => {
    const output = render(design({
      persistence: "postgres",
      http: "cors",
      exposeOpenApi: true,
      integrations: {
        auth: true,
        cors: true,
        rateLimit: true,
        headers: true,
        multipart: true,
        openapi: true,
        logger: true,
      },
    }));
    const app = output.files.get("apps/api/src/app/assembly/build-app.ts")!;
    const fullSystem = renderSystem({ integrations: { openapi: true } });
    const rootPackage = parseFixtureJson(fullSystem.entries.find(({ path }) => path === "package.json")!.content);
    const apiPackage = parseFixtureJson(fullSystem.entries.find(({ path }) => path === "apps/api/package.json")!.content);
    const exporter = output.files.get("apps/api/src/scripts/export-openapi.ts")!;

    expect(output.dependencies).toMatchObject({
      "@fastify/jwt": "10.2.6",
      "@fastify/cors": "11.3.1",
      "@fastify/rate-limit": "11.2.1",
      "@fastify/helmet": "13.2.0",
      "@fastify/multipart": "10.1.6",
      "@fastify/swagger": "9.9.2",
    });
    expect(app).toContain("removeAdditional: false");
    expect(app).toContain('errorResponseBuilder: () => ({ statusCode: 429, code: "RATE_LIMITED"');
    expect(app).toContain("return reply.code(status).send(errorBody(code));");
    expect(app).toContain("app.register(fastifyJwt");
    for (const plugin of ["fastifyCors", "fastifyRateLimit", "fastifyHelmet", "fastifyMultipart", "fastifySwagger"]) {
      expect(app).toContain(`app.register(${plugin}`);
    }
    expect(app).toContain('redact: { paths: ["*.token","*.secret"]');
    expect(app).toContain('app.get("/openapi.json"');
    expect(objectAt(rootPackage, "scripts")["openapi:export"]).toBe("npm run build:packages && npm run build --workspace @example/api");
    expect(objectAt(apiPackage, "scripts").postbuild).toBe("npm run openapi:export");
    expect(objectAt(apiPackage, "scripts")["openapi:export"]).toBe("node dist/src/scripts/export-openapi.js");
    expect(exporter).toContain('buildApp({ notesStorage: "memory", environment })');
    expect(exporter).not.toContain("process.env");
    expect(exporter).toContain("await app.ready()");
    expect(exporter).toContain("app.swagger()");
    expect(exporter).toContain('"openapi.json"');
    expect(exporter).toContain("await app.close()");
    expect(output.files.get("apps/api/tests/src/modules/notes/notes-api.integration.test.ts")).toContain("registers bounded multipart parsing");
    expect(output.files.get("apps/api/tests/src/modules/notes/notes-api.integration.test.ts")).toContain("onRoute");
    expect(output.files.get("apps/api/tests/src/modules/notes/notes-api.integration.test.ts")).toContain("Fastify's automatic HEAD sibling by default");
    expect(output.files.get("apps/api/tests/src/modules/notes/notes-api.integration.test.ts")).toContain("unknownField.statusCode, 400");
  });

  it("enables the CORS plugin when the client transport uses CORS", () => {
    const output = render(design({ http: "cors" }));
    expect(output.files.get("apps/api/src/app/assembly/build-app.ts")).toContain('from "@fastify/cors"');
    expect(output.files.get("apps/api/src/app/assembly/build-app.ts")).toContain("app.register(fastifyCors");
  });

  it("emits syntactically valid TypeScript across default and fully integrated modes", () => {
    for (const output of [
      render(),
      render(design({
        persistence: "postgres",
        http: "cors",
        integrations: {
          auth: true,
          cors: true,
          rateLimit: true,
          headers: true,
          multipart: true,
          openapi: true,
          logger: true,
        },
      })),
    ]) {
      const files = [...output.files.keys()].filter((filename) => filename.endsWith(".ts"));
      const options = { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest };
      const host = ts.createCompilerHost(options);
      host.getSourceFile = (filename) => {
        const text = output.files.get(filename);
        return text === undefined ? undefined : ts.createSourceFile(filename, text, options.target);
      };
      const program = ts.createProgram(files, options, host);
      for (const filename of files) {
        const source = program.getSourceFile(filename);
        expect(source, filename).toBeDefined();
        expect(program.getSyntacticDiagnostics(source).map(({ messageText }) => messageText), filename).toEqual([]);
      }
    }
  });

  it("keeps the in-flight abort hook in scope and uses a valid abort event listener", () => {
    const helper = render().files.get("apps/api/tests/support/notes-repository-contract.ts")!;
    const testStart = helper.indexOf("async () => {\n    let started = () => {};");
    const repositorySetup = helper.indexOf("await withRepository(factory, async (repository) => {");
    const hook = helper.indexOf("beforeCommit: async (_note, signal) => {");

    expect(testStart).toBeGreaterThanOrEqual(0);
    expect(repositorySetup).toBeGreaterThan(testStart);
    expect(hook).toBeGreaterThan(repositorySetup);
    expect(helper).toContain('signal.addEventListener("abort", () => resolve(), { once: true })');
    expect(helper).not.toContain('signal.addEventListener("abort", resolve, { once: true })');
  });

  it("keeps the PostgreSQL in-flight abort hook in its native test and uses a valid abort listener", () => {
    const postgresTests = render(design({ persistence: "postgres" })).files.get(
      "apps/api/tests/src/modules/notes/postgres-repository.integration.test.ts",
    )!;
    const testStart = postgresTests.indexOf('test("PostgreSQL aborts an in-flight pre-commit operation and leaves no write", async () => {');
    const repositorySetup = postgresTests.indexOf("const repository = createRepository({ beforeCommit: async (_note, signal) => {");
    const hook = postgresTests.indexOf('else signal.addEventListener("abort", () => resolve(), { once: true });');
    const directAssertion = postgresTests.indexOf("await assert.rejects(operation, RequestAbortedError);", testStart);
    const cleanup = postgresTests.indexOf("await repository.close();", directAssertion);

    expect(testStart).toBeGreaterThanOrEqual(0);
    expect(repositorySetup).toBeGreaterThan(testStart);
    expect(hook).toBeGreaterThan(repositorySetup);
    expect(directAssertion).toBeGreaterThan(hook);
    expect(cleanup).toBeGreaterThan(directAssertion);
    expect(postgresTests).toContain("if (signal.aborted) resolve();");
    expect(postgresTests).not.toContain('signal.addEventListener("abort", resolve, { once: true })');
  });
});
