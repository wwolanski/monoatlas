import { serverRuntimeCatalog, systemIntegrationCatalog } from "#src/features/architecture/catalogs.js";
import { collectPortableDependencies, createServerArchitecture, portableServerScopes, type ServerArchitectureConfig } from "#src/features/architecture/index.js";
import { CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER } from "#src/features/architecture/primitives.js";
import { projectFastifyOptions } from "#src/features/seed/domain/generation/fastify-option-projection.js";
import type { RuntimeExports, SystemDesign, SystemSelection } from "#src/features/seed/domain/generation/generation-model.types.js";
import { createBackgroundHandlerEntries, createBackgroundRuntimeEntries } from "#src/features/seed/infrastructure/generation/server-background-runtime.js";
import { runtimeHandlerFacadeExports, serverModuleFiles } from "#src/features/seed/infrastructure/generation/server-module-files.js";
import { serverModuleLayout } from "#src/features/seed/infrastructure/generation/server-module-layout.js";
import { backgroundLauncher, backgroundModuleExports, backgroundProcessFiles, backgroundStartup, renderBackgroundProcess } from "#src/features/seed/infrastructure/generation/server-runtime-process.js";
import {
  renderCreateNoteCommandTypesSource,
  renderCreateNoteUseCaseSource,
  renderDomainNoteSource,
  renderDomainNoteTypesSource,
  renderListNotesUseCaseSource,
  renderMemoryRepositorySource,
  renderMigrationScriptSource,
  renderMigrationSqlSource,
  renderNoteDtoMapperSource,
  renderPostgresRepositorySource,
  renderRepositoryPortSource,
  renderRepositoryPortTypesSource,
} from "#src/features/seed/infrastructure/generation/system-server-data-source.js";
import {
  renderNotesTestsSource,
  renderPostgresContractTestsSource,
  renderRepositoryContractTestsSource,
} from "#src/features/seed/infrastructure/generation/system-server-test-source.js";
const API_ROOT = "apps/api";
const NOTE_MODULE = API_ROOT + "/src/modules/notes";

function file(path: string, content: string) {
  return { kind: "file", path, content };
}

function source(lines: readonly string[]) {
  return lines.join("\n") + "\n";
}

function resolveDesign(design: SystemDesign) {
  if (!design || typeof design !== "object") throw new TypeError("System server design is required.");
  const httpOptions = design.applications?.api?.architecture?.fastify?.options;
  const persistence = design.modules?.notes?.storage;
  const http = design.applications?.client?.transport?.mode;
  const logging = design.applications?.api?.architecture?.logging ?? null;
  if (!httpOptions || !persistence || !["memory", "postgres"].includes(persistence) || !["proxy", "cors"].includes(http)) {
    throw new TypeError("System server design requires complete HTTP, transport and storage declarations.");
  }
  const integrations = {
    auth: Boolean(httpOptions.jwt), cors: Boolean(httpOptions.cors), rateLimit: Boolean(httpOptions.rateLimit),
    headers: Boolean(httpOptions.helmet), multipart: Boolean(httpOptions.multipart), openapi: Boolean(httpOptions.openapiExport),
    logger: Boolean(logging?.requests),
  };
  return { integrations, persistence, http, httpOptions, exposeHeadRoutes: design.exposeHeadRoutes ?? true,
    exposeOpenApi: Boolean(httpOptions.openapiPublication), logging };
}

function dependencyContributions(selection: SystemSelection) {
  const dependencies = {
    ...serverRuntimeCatalog.dependencies,
    "@example/contracts": "*",
    "@example/core": "*",
  };
  const devDependencies = { ...serverRuntimeCatalog.devDependencies, [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER };
  const active = [selection.persistence];
  for (const id of active) {
    const definition = systemIntegrationCatalog.integrations[id as keyof typeof systemIntegrationCatalog.integrations];
    if (!definition) throw new TypeError("System integration catalog is missing " + id + ".");
    Object.assign(dependencies, definition.dependencies);
    Object.assign(devDependencies, definition.devDependencies);
  }
  Object.assign(dependencies, projectFastifyOptions(selection.httpOptions).dependencies);
  return {
    dependencies: Object.fromEntries(Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b))),
    devDependencies: Object.fromEntries(Object.entries(devDependencies).sort(([a], [b]) => a.localeCompare(b))),
  };
}

function fastifyTypes(auth: boolean) {
  const lines = [
    "import \"fastify\";",
    "",
    "declare module \"fastify\" {",
    "  interface FastifyRequest {",
    "    tenantId: string | null;",
    "  }",
    "}",
  ];
  if (auth) {
    lines.push(
      "",
      "declare module \"@fastify/jwt\" {",
      "  interface FastifyJWT {",
      "    payload: { sub: string; tenantId: string };",
      "    user: { sub: string; tenantId: string };",
      "  }",
      "}",
    );
  }
  return source(lines);
}

function notesRoutes(auth: boolean, ports: string) {
  const security = auth ? ["      security: [{ bearerAuth: [] }],"] : [];
  return source([
    "import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from \"fastify\";",
    "import type { JsonSchemaToTsProvider } from \"@fastify/type-provider-json-schema-to-ts\";",
    "import { createNoteBodySchema, errorSchema, noteResponseSchema, notesResponseSchema } from \"@example/contracts/v1\";",
    "import type { ErrorDto } from \"@example/contracts/v1\";",
    "import { IdempotencyConflictError, InvalidNoteError, RequestAbortedError } from \"../../domain/note.ts\";",
    "import type { Note } from \"../../domain/note.types.ts\";",
    `import { PersistenceUnavailableError } from "../../application/${ports}notes-repository-port.ts";`,
    "import type { CreateNoteCommand } from \"../../application/use-cases/create-note.types.ts\";",
    "import { toNoteDto } from \"../mappers/note-dto-mapper.ts\";",
    "",
    "interface NotesRoutesOptions {",
    "  createNote: (command: CreateNoteCommand) => Promise<{ note: Note; replayed: boolean }>;",
    "  listNotes: (tenantId: string, signal: AbortSignal) => Promise<Note[]>;",
    "}",
    "",
    "function errorBody(code: ErrorDto[\"code\"], message: string): ErrorDto {",
    "  return { code, message };",
    "}",
    "",
    "function tenantIdFor(value: string | null): string {",
    "  if (value === null) {",
    "    throw new InvalidNoteError(\"A valid tenant context is required.\");",
    "  }",
    "  return value;",
    "}",
    "",
    "function requestSignal(request: FastifyRequest, reply: FastifyReply) {",
    "  const controller = new AbortController();",
    "  const onRequestClose = () => {",
    "    if (request.raw.aborted) controller.abort(new RequestAbortedError());",
    "  };",
    "  const onResponseClose = () => {",
    "    if (!reply.raw.writableEnded) controller.abort(new RequestAbortedError());",
    "  };",
    "  request.raw.once(\"close\", onRequestClose);",
    "  reply.raw.once(\"close\", onResponseClose);",
    "  onRequestClose();",
    "  return {",
    "    signal: controller.signal,",
    "    dispose: () => {",
    "      request.raw.removeListener(\"close\", onRequestClose);",
    "      reply.raw.removeListener(\"close\", onResponseClose);",
    "    },",
    "  };",
    "}",
    "",
    "function requestKeyFor(value: string | string[] | undefined): string | null {",
    "  if (value === undefined) return null;",
    "  if (Array.isArray(value) || value.length === 0 || value.length > 200 || value.trim() !== value) {",
    "    throw new InvalidNoteError(\"The idempotency key is invalid.\");",
    "  }",
    "  return value;",
    "}",
    "",
    "function requestError(error: unknown): ErrorDto {",
    "  if (error instanceof InvalidNoteError) {",
    "    return errorBody(\"INVALID_REQUEST\", \"The request is invalid.\");",
    "  }",
    "  if (error instanceof IdempotencyConflictError) return errorBody(\"IDEMPOTENCY_CONFLICT\", \"The idempotency key was already used for a different note.\");",
    "  return errorBody(\"INTERNAL_ERROR\", \"The request could not be completed.\");",
    "}",
    "",
    "export const registerNotesRoutes: FastifyPluginCallback<NotesRoutesOptions> = (app, options, done) => {",
    "  const typedApp = app.withTypeProvider<JsonSchemaToTsProvider>();",
    "  typedApp.get(\"/api/v1/notes\", {",
    "    schema: {",
    "      response: {",
    "        200: notesResponseSchema,",
    "        400: errorSchema,",
    "        401: errorSchema,",
    "        403: errorSchema,",
    "        409: errorSchema,",
    "        413: errorSchema,",
    "        429: errorSchema,",
    "        500: errorSchema,",
    "        503: errorSchema,",
    "      },",
    ...security,
    "    },",
    "  }, async (request, reply) => {",
    "    const context = requestSignal(request, reply);",
    "    try {",
    "      const notes = await options.listNotes(tenantIdFor(request.tenantId), context.signal);",
    "      return notes.map(toNoteDto);",
    "    } catch (error) {",
    "      if (error instanceof RequestAbortedError || request.raw.aborted) return await reply;",
    "      if (error instanceof PersistenceUnavailableError) {",
    "        return await reply.code(503).send(errorBody(\"DEPENDENCY_UNAVAILABLE\", \"The persistence service is unavailable.\"));",
    "      }",
    "      const body = requestError(error);",
    "      return await reply.code(body.code === \"INVALID_REQUEST\" ? 400 : 500).send(body);",
    "    } finally {",
    "      context.dispose();",
    "    }",
    "  });",
    "",
    "  typedApp.post(\"/api/v1/notes\", {",
    "    schema: {",
    "      body: createNoteBodySchema,",
    "      response: {",
    "        200: noteResponseSchema,",
    "        201: noteResponseSchema,",
    "        400: errorSchema,",
    "        401: errorSchema,",
    "        403: errorSchema,",
    "        409: errorSchema,",
    "        413: errorSchema,",
    "        429: errorSchema,",
    "        500: errorSchema,",
    "        503: errorSchema,",
    "      },",
    ...security,
    "    },",
    "  }, async (request, reply) => {",
    "    const context = requestSignal(request, reply);",
    "    try {",
    "      const command: CreateNoteCommand = {",
    "        tenantId: tenantIdFor(request.tenantId),",
    "        title: request.body.title,",
    "        tag: request.body.tag ?? null,",
    "        requestKey: requestKeyFor(request.headers[\"idempotency-key\"]),",
    "        signal: context.signal,",
    "      };",
    "      const result = await options.createNote(command);",
    "      const response = toNoteDto(result.note);",
    "      return await reply.code(result.replayed ? 200 : 201).send(response);",
    "    } catch (error) {",
    "      if (error instanceof RequestAbortedError || request.raw.aborted) return await reply;",
    "      if (error instanceof PersistenceUnavailableError) {",
    "        return await reply.code(503).send(errorBody(\"DEPENDENCY_UNAVAILABLE\", \"The persistence service is unavailable.\"));",
    "      }",
    "      const body = requestError(error);",
    "      return await reply.code(body.code === \"INVALID_REQUEST\" ? 400 : body.code === \"IDEMPOTENCY_CONFLICT\" ? 409 : 500).send(body);",
    "    } finally {",
    "      context.dispose();",
    "    }",
    "  });",
    "  done();",
    "};",
  ]);
}

function notesComposition(postgres: boolean, adapters: string) {
  const repositorySetup = postgres ? [
    "  const repository = options.repository ?? (() => {",
    '    if (options.storage === "memory") return createMemoryNotesRepository();',
    "    const databaseUrl = options.databaseUrl;",
    '    if (typeof databaseUrl !== "string" || databaseUrl.length === 0) {',
    '      throw new TypeError("DATABASE_URL is required for PostgreSQL persistence.");',
    "    }",
    "    let parsedDatabaseUrl: URL;",
    '    try { parsedDatabaseUrl = new URL(databaseUrl); } catch { throw new TypeError("DATABASE_URL must be a valid PostgreSQL URL."); }',
    '    if (!["postgres:", "postgresql:"].includes(parsedDatabaseUrl.protocol)) {',
    '      throw new TypeError("DATABASE_URL must use the PostgreSQL protocol.");',
    "    }",
    "    return createPostgresNotesRepository({ connectionString: databaseUrl });",
    "  })();",
  ] : ["  const repository = options.repository ?? createMemoryNotesRepository();"];
  return source([
    "import type { FastifyPluginAsync } from \"fastify\";",
    "",
    "import { createCreateNote } from \"../application/use-cases/create-note.ts\";",
    "import { createListNotes } from \"../application/use-cases/list-notes.ts\";",
    `import { createMemoryNotesRepository } from "../infrastructure/${adapters}in-memory-notes-repository-adapter.ts";`,
    ...(postgres ? [`import { createPostgresNotesRepository } from "../infrastructure/${adapters}postgres-notes-repository-adapter.ts";`] : []),
    "import type { NotesModuleOptions } from \"../notes-module.types.ts\";",
    "import { registerNotesRoutes } from \"../presentation/http/notes-routes.ts\";",
    "",
    "const registerNotesModule: FastifyPluginAsync<NotesModuleOptions> = async (app, options: NotesModuleOptions) => {",
    ...repositorySetup,
    '  app.addHook("onClose", async () => repository.close());',
    "  options.registerReadinessCheck(() => repository.ready());",
    "  await app.register(registerNotesRoutes, {",
    "    createNote: createCreateNote(repository),",
    "    listNotes: createListNotes(repository),",
    "  });",
    "};",
    "",
    "export default registerNotesModule;",
  ]);
}

function notesModuleTypes(postgres: boolean, ports: string) {
  return source([
    `import type { NotesRepository } from "./application/${ports}notes-repository-port.types.ts";`,
    "",
    "export interface NotesModuleOptions {",
    "  repository?: NotesRepository;",
    `  storage?: ${postgres ? '"memory" | "postgres"' : '"memory"'};`,
    ...(postgres ? ["  databaseUrl?: string;"] : []),
    "  registerReadinessCheck: (check: () => Promise<void>) => void;",
    "}",
  ]);
}

function notesModuleFacade(ports: string, runtimeExports: RuntimeExports) {
  return source([
    "export type { NotesModuleOptions } from \"./notes-module.types.ts\";",
    `export type { NotesRepository } from "./application/${ports}notes-repository-port.types.ts";`,
    "export type { Note } from \"./domain/note.types.ts\";",
    `export { PersistenceUnavailableError } from "./application/${ports}notes-repository-port.ts";`,
    "export { IdempotencyConflictError, InvalidNoteError, RequestAbortedError } from \"./domain/note.ts\";",
    ...runtimeHandlerFacadeExports(runtimeExports),
  ]);
}

function notesModuleHttpEntry() {
  return source([
    'import registerNotesModule from "./composition/fastify-plugin.ts";',
    "",
    "const registerHttp: typeof registerNotesModule = (app, options) => registerNotesModule(app, options);",
    "",
    "export default registerHttp;",
  ]);
}

function healthPlugin() {
  return source([
    "import type { FastifyPluginCallback } from \"fastify\";",
    "import type { JsonSchemaToTsProvider } from \"@fastify/type-provider-json-schema-to-ts\";",
    "",
    "interface HealthPluginOptions {",
    "  readinessChecks: readonly (() => Promise<void>)[];",
    "}",
    "",
    "const healthResponse = {",
    "  type: \"object\",",
    "  properties: { status: { type: \"string\", enum: [\"ok\"] } },",
    "  required: [\"status\"],",
    "  additionalProperties: false,",
    "} as const;",
    "",
    "const readyResponse = {",
    "  type: \"object\",",
    "  properties: { status: { type: \"string\", enum: [\"ready\"] } },",
    "  required: [\"status\"],",
    "  additionalProperties: false,",
    "} as const;",
    "",
    "const errorResponse = {",
    "  type: \"object\",",
    "  properties: { code: { type: \"string\" }, message: { type: \"string\" } },",
    "  required: [\"code\", \"message\"],",
    "  additionalProperties: false,",
    "} as const;",
    "",
    "const healthPlugin: FastifyPluginCallback<HealthPluginOptions> = (app, options, done) => {",
    "  const typedApp = app.withTypeProvider<JsonSchemaToTsProvider>();",
    "  typedApp.get(\"/health\", { schema: { response: { 200: healthResponse } } }, () => ({ status: \"ok\" as const }));",
    "  typedApp.get(\"/ready\", { schema: { response: { 200: readyResponse, 503: errorResponse } } }, async (_request, reply) => {",
    "    try {",
    "      await Promise.all(options.readinessChecks.map((check) => check()));",
    "      return { status: \"ready\" as const };",
    "    } catch {",
    "      return reply.code(503).send({ code: \"DEPENDENCY_UNAVAILABLE\", message: \"The service is not ready.\" });",
    "    }",
    "  });",
    "  done();",
    "};",
    "",
    "export default healthPlugin;",
  ]);
}

function buildAppSource(selection: SystemSelection, extraModules: readonly string[], publicEntry: string) {
  const auth = selection.integrations.auth;
  const integrations = selection.integrations;
  const httpProjection = projectFastifyOptions(selection.httpOptions, { environmentExpression: "(options.environment ?? process.env)" });
  const imports = [
    "import Fastify, { type FastifyInstance, type FastifyServerOptions } from \"fastify\";",
    "import type { JsonSchemaToTsProvider } from \"@fastify/type-provider-json-schema-to-ts\";",
    "import type { ErrorDto } from \"@example/contracts/v1\";",
    ...extraModules.map((id, index) => `import registerModule${index} from "../../modules/${id}/register-http.ts";`),
    `import registerNotesModule from "../../modules/notes/register-http.ts";`,
    `import { IdempotencyConflictError, InvalidNoteError, PersistenceUnavailableError, type NotesModuleOptions, type NotesRepository } from "../../modules/notes/${publicEntry}";`,
    "import healthPlugin from \"../plugins/health.ts\";",
  ];
  imports.push(...httpProjection.imports);

  const pluginRegistration = [...httpProjection.registrations];

  const options = [
    "interface AppOptions {",
    "  repository?: NotesRepository;",
    '  notesStorage?: NotesModuleOptions["storage"];',
    ...(httpProjection.openapiExport ? ["  routeObserver?: (route: unknown) => void;"] : []),
    "  environment?: NodeJS.ProcessEnv;",
    "  logger?: FastifyServerOptions[\"logger\"];",
    "  bodyLimit?: number;",
    "}",
    "",
    "const messages = {",
    "  INVALID_REQUEST: \"The request is invalid.\",",
    "  UNAUTHORIZED: \"Authentication is required.\",",
    "  CORS_ORIGIN_DENIED: \"The request origin is not allowed.\",",
    "  NOT_FOUND: \"Route not found.\",",
    "  PAYLOAD_TOO_LARGE: \"The request payload is too large.\",",
    "  RATE_LIMITED: \"Too many requests.\",",
    "  DEPENDENCY_UNAVAILABLE: \"The persistence service is unavailable.\",",
    "  IDEMPOTENCY_CONFLICT: \"The idempotency key was already used for a different note.\",",
    "  INTERNAL_ERROR: \"The request could not be completed.\",",
    "} as const satisfies Record<string, string>;",
    "",
    "function errorBody(code: string, message?: string): ErrorDto {",
    "  const safeCode = Object.hasOwn(messages, code) ? code as keyof typeof messages : \"INTERNAL_ERROR\";",
    "  return { code: safeCode, message: message ?? messages[safeCode] };",
    "}",
    "",
    "function statusCodeFor(error: unknown): number {",
    "  if (error instanceof InvalidNoteError) return 400;",
    "  if (error instanceof IdempotencyConflictError) return 409;",
    "  if (error instanceof PersistenceUnavailableError) return 503;",
    "  if (typeof error !== \"object\" || error === null || !(\"statusCode\" in error)) return 500;",
    "  const value = error.statusCode;",
    "  return typeof value === \"number\" && Number.isInteger(value) && value >= 400 && value <= 599 ? value : 500;",
    "}",
    "",
    "function publicCodeFor(error: unknown, status: number): string {",
    "  if (error instanceof InvalidNoteError) return \"INVALID_REQUEST\";",
    "  if (error instanceof IdempotencyConflictError) return \"IDEMPOTENCY_CONFLICT\";",
    "  if (error instanceof PersistenceUnavailableError) return \"DEPENDENCY_UNAVAILABLE\";",
    "  if (typeof error === \"object\" && error !== null && \"code\" in error &&",
    "      typeof error.code === \"string\" && Object.hasOwn(messages, error.code)) return error.code;",
    "  if (status === 400) return \"INVALID_REQUEST\";",
    "  if (status === 401) return \"UNAUTHORIZED\";",
    "  if (status === 403) return \"CORS_ORIGIN_DENIED\";",
    "  if (status === 404) return \"NOT_FOUND\";",
    "  if (status === 413) return \"PAYLOAD_TOO_LARGE\";",
    "  if (status === 429) return \"RATE_LIMITED\";",
    "  if (status === 503) return \"DEPENDENCY_UNAVAILABLE\";",
    "  return \"INTERNAL_ERROR\";",
    "}",
    "",
    "function validTenantId(value: unknown): value is string {",
    "  return typeof value === \"string\" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);",
    "}",
    "",
  ];
  const openApiRoute: string[] = [];
  const notesRegistration = auth ? [
    "  app.register(async function authenticatedNotesScope(scope: FastifyInstance) {",
    "    scope.addHook(\"preHandler\", async (request, reply) => {",
    "      try {",
    "        await request.jwtVerify();",
    "      } catch {",
    "        return reply.code(401).send(errorBody(\"UNAUTHORIZED\"));",
    "      }",
    "      if (!request.user || typeof request.user.sub !== \"string\" || !validTenantId(request.user.tenantId)) {",
    "        return reply.code(401).send(errorBody(\"UNAUTHORIZED\"));",
    "      }",
    "      request.tenantId = request.user.tenantId;",
    "    });",
    "    await scope.register(registerNotesModule, notesOptions);",
    "  });",
  ] : [
    "  app.register(registerNotesModule, notesOptions);",
  ];
  return source([
    ...imports,
    "",
    ...options,
    "",
    "export function buildApp(options: AppOptions = {}): FastifyInstance {",
    "  const bodyLimit = options.bodyLimit ?? 1_048_576;",
    "  if (!Number.isSafeInteger(bodyLimit) || bodyLimit < 1) throw new TypeError(\"bodyLimit must be a positive safe integer.\");",
    integrations.logger ? [
      "  const configuredLogger = options.logger && typeof options.logger === \"object\" ? options.logger : {};",
      "  const logger = {",
      "    ...configuredLogger,",
      "    level: (options.environment ?? process.env).LOG_LEVEL ?? configuredLogger.level ?? \"info\",",
      `    redact: { paths: ${JSON.stringify(selection.logging!.redact)}, censor: "[Redacted]" },`,
      "  };",
    ].join("\n") : "  const logger = false;",
    `  const app = Fastify({ bodyLimit, logger,${selection.exposeHeadRoutes ? "" : " exposeHeadRoutes: false,"} ajv: { customOptions: { removeAdditional: false } } }).withTypeProvider<JsonSchemaToTsProvider>();`,
    ...(httpProjection.openapiExport ? ["  app.addHook(\"onRoute\", (route) => options.routeObserver?.(route));"] : []),
    "  const readinessChecks: Array<() => Promise<void>> = [];",
    ...(selection.persistence === "postgres" ? ["  const databaseUrl = (options.environment ?? process.env).DATABASE_URL;"] : []),
    "  const notesOptions: NotesModuleOptions = {",
    "    ...(options.repository ? { repository: options.repository } : {}),",
    "    ...(options.notesStorage ? { storage: options.notesStorage } : {}),",
    ...(selection.persistence === "postgres" ? ["    ...(databaseUrl !== undefined ? { databaseUrl } : {}),"] : []),
    "    registerReadinessCheck: (check) => { readinessChecks.push(check); },",
    "  };",
    "  app.decorateRequest(\"tenantId\", null);",
    "  app.addHook(\"onRequest\", (request, _reply, done) => {",
    "    const header = request.headers[\"x-tenant-id\"];",
    "    request.tenantId = header === undefined ? \"public\" : validTenantId(header) ? header : null;",
    "    done();",
    "  });",
    "  app.setErrorHandler((error, request, reply) => {",
    "    if (request.raw.aborted) return reply;",
    "    const status = statusCodeFor(error);",
    "    const code = publicCodeFor(error, status);",
    integrations.logger
      ? "    if (status >= 500) request.log.error({ errorCode: code, requestId: request.id }, \"Request failed.\");"
      : "",
    "    return reply.code(status).send(errorBody(code));",
    "  });",
    "  app.setNotFoundHandler((_request, reply) => reply.code(404).send(errorBody(\"NOT_FOUND\")));",
    "  // monoatlas:managed-http-options:v1",
    ...httpProjection.setup,
    ...pluginRegistration,
    ...openApiRoute,
    "  // monoatlas:managed-http-options:v1:end",
    "  app.register(healthPlugin, { readinessChecks });",
    ...notesRegistration,
    ...extraModules.map((_, index) => `  app.register(registerModule${index});`),
    "  return app;",
    "}",
  ].filter((line) => line !== ""));
}

function bootstrapSource(architecture: ServerArchitectureConfig, filename: string) {
  const background = backgroundStartup(architecture, filename, "startServer");
  const closing = background.startup.length ? [
    "  const resources: Array<{ close(): Promise<void> }> = [];",
    "  const closeResources = async () => {",
    "    const results = await Promise.allSettled([app.close(), ...resources.map((resource) => resource.close())]);",
    "    const failures = results.flatMap((result) => result.status === \"rejected\" ? [result.reason] : []);",
    "    if (failures.length) throw new AggregateError(failures, \"Server shutdown failed.\");",
    "  };",
  ] : [];
  const close = closing.length ? "closeResources()" : "app.close()";
  const launch = "startServer(readRuntimeConfig(process.env))";
  const launchLines = background.startupCalls.length || background.hasTopLevel
    ? backgroundLauncher([launch, ...background.startupCalls], filename, background.hasTopLevel).map((line) => `    ${line}`)
    : [`    await ${launch};`];
  return source([
    "import { pathToFileURL } from \"node:url\";",
    "",
    "import { buildApp } from \"../assembly/build-app.ts\";",
    ...background.imports,
    "",
    "interface RuntimeConfig {",
    "  host: string;",
    "  port: number;",
    "}",
    "",
    "export function readRuntimeConfig(environment: NodeJS.ProcessEnv = process.env): RuntimeConfig {",
    "  const host = environment.HOST ?? \"127.0.0.1\";",
    "  if (host.length === 0 || host.trim() !== host || /\\s/.test(host)) {",
    "    throw new TypeError(\"HOST must be a non-empty host name or address without whitespace.\");",
    "  }",
    "  const rawPort = environment.PORT ?? \"3000\";",
    "  if (!/^\\d+$/.test(rawPort)) throw new TypeError(\"PORT must be an integer between 1 and 65535.\");",
    "  const port = Number(rawPort);",
    "  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {",
    "    throw new TypeError(\"PORT must be an integer between 1 and 65535.\");",
    "  }",
    "  return { host, port };",
    "}",
    "",
    "export async function startServer(config: RuntimeConfig = readRuntimeConfig()) {",
    "  const app = buildApp();",
    ...closing,
    "  try {",
    ...background.startup.map((line) => `    ${line}`),
    "    await app.listen(config);",
    "  } catch {",
    `    try { await ${close}; } catch { /* cleanup is best effort after startup failure */ }`,
    "    throw new Error(\"Server startup failed.\");",
    "  }",
    "  let closing: Promise<void> | null = null;",
    "  const removeSignalHandlers = () => {",
    "    process.removeListener(\"SIGINT\", onSignal);",
    "    process.removeListener(\"SIGTERM\", onSignal);",
    "  };",
    "  const close = () => {",
    `    closing ??= ${close}.finally(removeSignalHandlers);`,
    "    return closing;",
    "  };",
    "  const onSignal = () => {",
    "    void close().catch(() => {",
    "      process.stderr.write(\"Server shutdown failed.\\n\");",
    "      process.exitCode = 1;",
    "    });",
    "  };",
    "  process.once(\"SIGINT\", onSignal);",
    "  process.once(\"SIGTERM\", onSignal);",
    "  return { app, close };",
    "}",
    "",
    ...background.definitions,
    ...background.topLevel,
    "const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;",
    "if (isMain) {",
    "  try {",
    ...launchLines,
    "  } catch {",
    "    process.stderr.write(\"Server startup failed.\\n\");",
    "    process.exitCode = 1;",
    "  }",
    "}",
  ]);
}

function openApiExportSource(selection: SystemSelection) {
  return source([
    'import { mkdir, writeFile } from "node:fs/promises";',
    'import { dirname, resolve } from "node:path";',
    '',
    'import { buildApp } from "../app/assembly/build-app.js";',
    '',
    'const environment = {',
    ...(selection.httpOptions.jwt ? [`  ${selection.httpOptions.jwt.secretEnv}: "monoatlas-openapi-export-placeholder-secret-32-bytes",`] : []),
    ...(selection.httpOptions.cors && "env" in selection.httpOptions.cors.origin && selection.httpOptions.cors.origin.env ? [`  ${selection.httpOptions.cors.origin.env}: "http://localhost:3000",`] : []),
    '};',
    'const app = buildApp({ notesStorage: "memory", environment });',
    `const outputPath = resolve(process.cwd(), ${JSON.stringify(selection.httpOptions.openapiExport!.artifact)});`,
    '',
    'try {',
    '  await app.ready();',
    '  const document = app.swagger();',
    '  if (!document || typeof document !== "object" || !document.paths) {',
    '    throw new Error("Fastify did not produce an OpenAPI paths document.");',
    '  }',
    '  await mkdir(dirname(outputPath), { recursive: true });',
    '  await writeFile(outputPath, `${JSON.stringify(document, null, 2)}\\n`, { encoding: "utf8" });',
    '  process.stdout.write(`Wrote ${outputPath}\\n`);',
    '} finally {',
    '  await app.close();',
    '}',
  ]);
}

/** Render the API application boundary and persistence adapters for the system seed. */
export function createSystemServerRuntime(
  design: SystemDesign, architecture: ServerArchitectureConfig = createServerArchitecture({ units: ["notes"] }),
  fastifyModules?: Record<string, string>,
): { dependencies: { [k: string]: string; }; devDependencies: { [k: string]: string; }; entries: { kind: string; path: string; content: string; }[]; } {
  const { entries: architectureEntries, modules } = architecture;
  const publicEntry = architectureEntries.public;
  const extraModules = Object.keys(modules).filter((id) => id !== "notes");
  const httpModules = extraModules.filter((id) => !fastifyModules || Object.hasOwn(fastifyModules, id));
  const layout = serverModuleLayout(modules.notes);
  const { ports, adapters } = layout;
  const selection = resolveDesign(design);
  const dependencies = dependencyContributions(selection);
  Object.assign(dependencies.dependencies, collectPortableDependencies(portableServerScopes(architecture, ".")));
  const notesRuntime = backgroundModuleExports(architecture, "notes");
  const main = "src/app/bootstrap/main.ts";
  const entries = [
    ...extraModules.flatMap((id, index) => serverModuleFiles(API_ROOT, id, index, { example: false, publicEntry,
      runtimeExports: backgroundModuleExports(architecture, id), httpRegistration: httpModules.includes(id) })),
    file(`${NOTE_MODULE}/domain/note.ts`, renderDomainNoteSource()),
    file(`${NOTE_MODULE}/domain/note.types.ts`, renderDomainNoteTypesSource()),
    file(`${NOTE_MODULE}/application/${ports}notes-repository-port.ts`, renderRepositoryPortSource()),
    file(`${NOTE_MODULE}/application/${ports}notes-repository-port.types.ts`, renderRepositoryPortTypesSource(layout)),
    file(`${NOTE_MODULE}/application/use-cases/create-note.ts`, renderCreateNoteUseCaseSource(layout)),
    file(`${NOTE_MODULE}/application/use-cases/create-note.types.ts`, renderCreateNoteCommandTypesSource()),
    file(`${NOTE_MODULE}/application/use-cases/list-notes.ts`, renderListNotesUseCaseSource(layout)),
    file(`${NOTE_MODULE}/presentation/mappers/note-dto-mapper.ts`, renderNoteDtoMapperSource()),
    file(`${NOTE_MODULE}/presentation/http/notes-routes.ts`, notesRoutes(selection.integrations.auth, ports)),
    file(`${NOTE_MODULE}/infrastructure/${adapters}in-memory-notes-repository-adapter.ts`, renderMemoryRepositorySource(layout)),
    file(`${NOTE_MODULE}/composition/fastify-plugin.ts`, notesComposition(selection.persistence === "postgres", adapters)),
    file(`${NOTE_MODULE}/notes-module.types.ts`, notesModuleTypes(selection.persistence === "postgres", ports)),
    file(`${NOTE_MODULE}/${publicEntry}`, notesModuleFacade(ports, notesRuntime)),
    file(`${NOTE_MODULE}/register-http.ts`, notesModuleHttpEntry()),
    file(`${API_ROOT}/src/app/assembly/fastify.types.d.ts`, fastifyTypes(selection.integrations.auth)),
    file(`${API_ROOT}/src/app/plugins/health.ts`, healthPlugin()),
    file(`${API_ROOT}/src/app/assembly/build-app.ts`, buildAppSource(selection, httpModules, publicEntry)),
    file(`${API_ROOT}/${main}`, bootstrapSource(architecture, main)),
    ...(selection.httpOptions.openapiExport ? [file(`${API_ROOT}/src/scripts/export-openapi.ts`, openApiExportSource(selection))] : []),
    ...backgroundProcessFiles(architecture).filter((file) => file !== main)
      .map((filename) => file(`${API_ROOT}/${filename}`, renderBackgroundProcess(architecture, filename))),
    ...createBackgroundRuntimeEntries(API_ROOT, architecture),
    ...createBackgroundHandlerEntries(API_ROOT, architecture),
    file(`${API_ROOT}/tests/support/notes-repository-contract.ts`, renderRepositoryContractTestsSource(selection.persistence === "postgres", publicEntry)),
    file(`${API_ROOT}/tests/src/modules/notes/notes-api.integration.test.ts`, renderNotesTestsSource(selection, adapters)),
  ];
  if (selection.persistence === "postgres") {
    entries.push(
      file(`${NOTE_MODULE}/infrastructure/${adapters}postgres-notes-repository-adapter.ts`, renderPostgresRepositorySource(layout)),
      file(`${API_ROOT}/migrations/001-notes.sql`, renderMigrationSqlSource()),
      file(`${API_ROOT}/scripts/migrate.ts`, renderMigrationScriptSource()),
      file(`${API_ROOT}/tests/src/modules/notes/postgres-repository.integration.test.ts`, renderPostgresContractTestsSource(publicEntry, adapters)),
    );
  }
  return { entries, ...dependencies };
}
