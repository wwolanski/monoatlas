import { describe, expect, it } from "vitest";
import ts from "typescript";

import { createSystemServerRuntime } from "#src/infrastructure/generation/system-server-runtime.js";

const emptyIntegrations = () => ({
  auth: false,
  cors: false,
  rateLimit: false,
  headers: false,
  multipart: false,
  openapi: false,
  logger: false,
});

function design(overrides = {}) {
  return {
    persistence: "memory",
    http: "proxy",
    integrations: { ...emptyIntegrations(), ...overrides.integrations },
    ...overrides,
  };
}

function render(value = design()) {
  const result = createSystemServerRuntime(value);
  const files = new Map(result.entries.map(({ path, content }) => [path, content]));
  return { ...result, files };
}

describe("system server runtime renderer", () => {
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
    expect(output.files.get("apps/api/src/app/assembly/build-app.ts")).not.toContain("fastify.types.js");
    expect(output.files.get("apps/api/src/app/assembly/fastify.types.d.ts")).toContain('declare module "fastify"');
    expect(output.files.get("apps/api/src/modules/notes/index.ts")).toContain("./composition/repository.js");
    expect(output.files.get("apps/api/src/modules/notes/index.ts")).not.toContain("./infrastructure/adapters/");
    expect(output.files.get("apps/api/src/modules/notes/composition/repository.ts")).toContain("createMemoryAdapter");
    expect(output.files.get("apps/api/src/app/assembly/build-app.ts")).toContain(
      'from "../../modules/notes/index.js"',
    );
    expect(output.files.get("apps/api/src/app/plugins/health.ts")).toContain(
      'from "../../modules/notes/index.js"',
    );
    expect(output.files.get("apps/api/src/modules/notes/domain/note.ts")).not.toContain("statusCode");
    expect(output.files.get("apps/api/src/app/assembly/build-app.ts")).not.toContain("@fastify/jwt");
    expect(output.files.get("apps/api/tests/notes.test.ts")).toContain("registerNotesRepositoryContract");
    expect(output.files.get("apps/api/src/modules/notes/infrastructure/adapters/in-memory-notes-repository.ts")).toContain("withKeyLock");
    expect(output.files.get("apps/api/src/modules/notes/infrastructure/adapters/in-memory-notes-repository.ts")).toContain("IdempotencyConflictError");
    const routes = output.files.get("apps/api/src/modules/notes/presentation/http/notes-routes.ts");
    expect(routes).toContain('reply.raw.once("close", onResponseClose)');
    expect(routes).toContain("if (!reply.raw.writableEnded) controller.abort");
    expect(routes).toContain("200: notesResponseSchema");
    expect(routes).toContain("503: errorSchema");
    expect(routes).toContain("body: createNoteBodySchema");
    expect(routes).not.toContain("schema: listSchema");
    expect(routes).not.toContain("...errorResponses");
    expect(output.files.get("apps/api/tests/notes.test.ts")).toContain(
      "aborts in-flight writes when a client disconnects after its body is received",
    );
  });

  it("renders PostgreSQL migrations and a required separate durable contract suite", () => {
    const output = render(design({ persistence: "postgres" }));

    expect(output.dependencies.pg).toBe("8.23.1");
    expect(output.devDependencies["@types/pg"]).toBe("8.23.1");
    expect(output.entries.map(({ path }) => path)).toContain("apps/api/migrations/001-notes.sql");
    expect(output.entries.map(({ path }) => path)).toContain("apps/api/tests/postgres.contract.ts");
    const migration = output.files.get("apps/api/scripts/migrate.ts");
    expect(migration).toContain('import { Pool, type PoolClient } from "pg"');
    expect(migration).toContain("let client: PoolClient | undefined;");
    expect(migration).toContain("connectionTimeoutMillis: 1500");
    expect(migration).not.toContain("ReturnType<typeof pool.connect>");
    expect(output.files.get("apps/api/tests/postgres.contract.ts")).toContain("DATABASE_URL is required");
    expect(output.files.get("apps/api/src/modules/notes/infrastructure/adapters/postgres-notes-repository.ts")).toContain("statement_timeout: 5000");
    expect(output.files.get("apps/api/src/modules/notes/infrastructure/adapters/postgres-notes-repository.ts")).toContain("lock_timeout: 1000");
    const postgresAdapter = output.files.get("apps/api/src/modules/notes/infrastructure/adapters/postgres-notes-repository.ts");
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
    expect(output.files.get("apps/api/src/modules/notes/infrastructure/adapters/postgres-notes-repository.ts")).toContain("pool.on(\"error\"");
    expect(output.files.get("apps/api/src/modules/notes/infrastructure/adapters/postgres-notes-repository.ts")).toContain(
      "void pending.then((lateClient) => lateClient.release(), () => undefined);\n        throw error;\n      }\n      throw new PersistenceUnavailableError();",
    );
    expect(output.files.get("apps/api/src/modules/notes/composition/repository.ts")).toContain("createPostgresNotesRepository");
    expect(output.files.get("apps/api/src/app/assembly/build-app.ts")).toContain("createPostgresNotesRepository");
    expect(output.files.get("apps/api/src/app/bootstrap/main.ts")).not.toContain("migrate");
  });

  it("activates only selected optional plugins and their catalog dependencies", () => {
    const output = render(design({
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
    }));
    const app = output.files.get("apps/api/src/app/assembly/build-app.ts");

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
    expect(app).toContain("scope.register(fastifyJwt");
    for (const plugin of ["fastifyCors", "fastifyRateLimit", "fastifyHelmet", "fastifyMultipart", "fastifySwagger"]) {
      expect(app).toContain(`app.register(${plugin}`);
    }
    expect(app).toContain('redact: { paths: LOGGER_REDACTIONS');
    expect(app).toContain('app.get("/openapi.json"');
    expect(output.files.get("apps/api/tests/notes.test.ts")).toContain("registers bounded multipart parsing");
    expect(output.files.get("apps/api/tests/notes.test.ts")).toContain("publishes OpenAPI only when enabled");
    expect(output.files.get("apps/api/tests/notes.test.ts")).toContain("unknownField.statusCode, 400");
  });

  it("rejects CORS transport without its independently selected plugin", () => {
    expect(() => createSystemServerRuntime(design({ http: "cors" }))).toThrow(/requires the CORS integration/);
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
      for (const [filename, content] of output.files) {
        if (!filename.endsWith(".ts")) continue;
        const parsed = ts.createSourceFile(filename, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
        expect(parsed.parseDiagnostics.map(({ messageText }) => messageText), filename).toEqual([]);
      }
    }
  });

  it("keeps the in-flight abort hook in scope and uses a valid abort event listener", () => {
    const helper = render().files.get("apps/api/tests/support/notes-repository-contract.ts");
    const testStart = helper.indexOf("async () => {\n    let started = () => {};");
    const repositorySetup = helper.indexOf("await withRepository(factory, async (repository) => {");
    const hook = helper.indexOf("beforeCommit: async (_note, signal) => {");

    expect(testStart).toBeGreaterThanOrEqual(0);
    expect(repositorySetup).toBeGreaterThan(testStart);
    expect(hook).toBeGreaterThan(repositorySetup);
    expect(helper).toContain('signal.addEventListener("abort", () => resolve(), { once: true })');
    expect(helper).not.toContain('signal.addEventListener("abort", resolve, { once: true })');
  });
});
