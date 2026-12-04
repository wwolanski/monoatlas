import { CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER } from "#src/domain/architecture/consumer-typescript.js";
import serverRuntimeCatalog from "#src/domain/architecture/server-runtime-catalog.json" with { type: "json" };
import systemIntegrationCatalog from "#src/domain/architecture/system-integration-catalog.json" with { type: "json" };
import { runtimeHandlerFacadeExports, serverModuleFiles } from "#src/infrastructure/generation/server-module-files.js";
import { serverModuleLayout } from "#src/infrastructure/generation/server-module-layout.js";
import { backgroundLauncher, backgroundModuleExports, backgroundProcessFiles, backgroundStartup, renderBackgroundProcess } from "#src/infrastructure/generation/server-runtime-process.js";
import { createBackgroundHandlerEntries, createBackgroundRuntimeEntries } from "#src/infrastructure/generation/server-runtime.js";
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
} from "#src/infrastructure/generation/system-server-data-source.js";
import {
  renderNotesTestsSource,
  renderPostgresContractTestsSource,
  renderRepositoryContractTestsSource,
} from "#src/infrastructure/generation/system-server-test-source.js";

const API_ROOT = "apps/api";
const NOTE_MODULE = API_ROOT + "/src/modules/notes";
const INTEGRATION_IDS = ["auth", "cors", "rateLimit", "headers", "multipart", "openapi", "logger"];

function file(path, content) {
  return { kind: "file", path, content };
}

function source(lines) {
  return lines.join("\n") + "\n";
}

function resolveDesign(design) {
  if (!design || typeof design !== "object") throw new TypeError("System server design is required.");
  if (!["memory", "postgres"].includes(design.persistence)) {
    throw new TypeError("System server persistence must be memory or postgres.");
  }
  if (!["proxy", "cors"].includes(design.http)) {
    throw new TypeError("System server HTTP mode must be proxy or cors.");
  }
  const integrations = {};
  for (const id of INTEGRATION_IDS) {
    const enabled = design.integrations?.[id] ?? false;
    if (typeof enabled !== "boolean") throw new TypeError("System integration selections must be booleans.");
    integrations[id] = enabled;
  }
  if (design.http === "cors" && !integrations.cors) {
    throw new TypeError("HTTP CORS mode requires the CORS integration.");
  }
  return { integrations, persistence: design.persistence, http: design.http, exposeHeadRoutes: design.exposeHeadRoutes ?? true };
}

function dependencyContributions(selection) {
  const dependencies = {
    ...serverRuntimeCatalog.dependencies,
    "@example/contracts": "*",
    "@example/core": "*",
  };
  const devDependencies = { ...serverRuntimeCatalog.devDependencies, [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER };
  const active = [
    ...Object.entries(selection.integrations).filter(([, enabled]) => enabled).map(([id]) => id),
    selection.persistence,
  ];
  for (const id of active) {
    const definition = systemIntegrationCatalog.integrations[id];
    if (!definition) throw new TypeError("System integration catalog is missing " + id + ".");
    Object.assign(dependencies, definition.dependencies);
    Object.assign(devDependencies, definition.devDependencies);
  }
  return {
    dependencies: Object.fromEntries(Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b))),
    devDependencies: Object.fromEntries(Object.entries(devDependencies).sort(([a], [b]) => a.localeCompare(b))),
  };
}

function fastifyTypes(auth, publicEntry) {
  const lines = [
    "import \"fastify\";",
    `import type { NotesRepository } from "../../modules/notes/${publicEntry}";`,
    "",
    "declare module \"fastify\" {",
    "  interface FastifyInstance {",
    "    notesRepository: NotesRepository;",
    "  }",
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

function notesRoutes(auth, ports) {
  const security = auth ? ["      security: [{ bearerAuth: [] }],"] : [];
  return source([
    "import type { FastifyPluginAsync } from \"fastify\";",
    "import type { JsonSchemaToTsProvider } from \"@fastify/type-provider-json-schema-to-ts\";",
    "import { createNoteBodySchema, errorSchema, noteResponseSchema, notesResponseSchema } from \"@example/contracts/v1\";",
    "import type { CreateNoteBody, ErrorDto } from \"@example/contracts/v1\";",
    "import { IdempotencyConflictError, InvalidNoteError, RequestAbortedError } from \"../../domain/note.ts\";",
    `import { PersistenceUnavailableError } from "../../application/${ports}notes-repository.ts";`,
    "import type { CreateNoteCommand } from \"../../application/use-cases/create-note.types.ts\";",
    "import { toNoteDto } from \"../mappers/note-dto-mapper.ts\";",
    "",
    "interface NotesRoutesOptions {",
    "  createNote: (command: CreateNoteCommand) => Promise<{ note: import(\"../../domain/note.types.ts\").Note; replayed: boolean }>;",
    "  listNotes: (tenantId: string, signal: AbortSignal) => Promise<import(\"../../domain/note.types.ts\").Note[]>;",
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
    "function requestSignal(request: import(\"fastify\").FastifyRequest, reply: import(\"fastify\").FastifyReply) {",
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
    "export const registerNotesRoutes: FastifyPluginAsync<NotesRoutesOptions> = async (app, options) => {",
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
    "      if (error instanceof RequestAbortedError || request.raw.aborted) return reply;",
    "      if (error instanceof PersistenceUnavailableError) {",
    "        return reply.code(503).send(errorBody(\"DEPENDENCY_UNAVAILABLE\", \"The persistence service is unavailable.\"));",
    "      }",
    "      const body = requestError(error);",
    "      return reply.code(body.code === \"INVALID_REQUEST\" ? 400 : 500).send(body);",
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
    "        title: (request.body as CreateNoteBody).title,",
    "        tag: (request.body as CreateNoteBody).tag ?? null,",
    "        requestKey: requestKeyFor(request.headers[\"idempotency-key\"]),",
    "        signal: context.signal,",
    "      };",
    "      const result = await options.createNote(command);",
    "      const response = toNoteDto(result.note);",
    "      return result.replayed ? reply.code(200).send(response) : reply.code(201).send(response);",
    "    } catch (error) {",
    "      if (error instanceof RequestAbortedError || request.raw.aborted) return reply;",
    "      if (error instanceof PersistenceUnavailableError) {",
    "        return reply.code(503).send(errorBody(\"DEPENDENCY_UNAVAILABLE\", \"The persistence service is unavailable.\"));",
    "      }",
    "      const body = requestError(error);",
    "      return reply.code(body.code === \"INVALID_REQUEST\" ? 400 : body.code === \"IDEMPOTENCY_CONFLICT\" ? 409 : 500).send(body);",
    "    } finally {",
    "      context.dispose();",
    "    }",
    "  });",
    "};",
  ]);
}

function notesComposition(ports) {
  return source([
    "import type { FastifyPluginAsync } from \"fastify\";",
    "",
    "import { createCreateNote } from \"../application/use-cases/create-note.ts\";",
    "import { createListNotes } from \"../application/use-cases/list-notes.ts\";",
    `import type { NotesRepository } from "../application/${ports}notes-repository.types.ts";`,
    "import type { NotesModuleOptions } from \"../notes-module.types.ts\";",
    "import { registerNotesRoutes } from \"../presentation/http/notes-routes.ts\";",
    "",
    "const registerNotesModule: FastifyPluginAsync<NotesModuleOptions> = async (app, options) => {",
    "  await app.register(registerNotesRoutes, {",
    "    createNote: createCreateNote(options.repository),",
    "    listNotes: createListNotes(options.repository),",
    "  });",
    "};",
    "",
    "export default registerNotesModule;",
  ]);
}

function notesModuleTypes(ports) {
  return source([
    `import type { NotesRepository } from "./application/${ports}notes-repository.types.ts";`,
    "",
    "export interface NotesModuleOptions {",
    "  repository: NotesRepository;",
    "}",
  ]);
}

function notesRepositoryFactory(postgres, ports, adapters) {
  const imports = [
    "import type { Note } from \"../domain/note.types.ts\";",
    `import type { NotesRepository } from "../application/${ports}notes-repository.types.ts";`,
    `import { createMemoryNotesRepository as createMemoryAdapter } from "../infrastructure/${adapters}in-memory-notes-repository.ts";`,
  ];
  if (postgres) imports.push(`import { createPostgresNotesRepository as createPostgresAdapter } from "../infrastructure/${adapters}postgres-notes-repository.ts";`);
  const lines = [
    ...imports,
    "",
    "interface MemoryNotesRepositoryOptions {",
    "  beforeCommit?: (note: Note, signal: AbortSignal) => void | Promise<void>;",
    "}",
    "",
    "export function createMemoryNotesRepository(options: MemoryNotesRepositoryOptions = {}): NotesRepository {",
    "  return createMemoryAdapter(options);",
    "}",
  ];
  if (postgres) {
    lines.push(
      "",
      "interface PostgresNotesRepositoryOptions {",
      "  connectionString: string;",
      "  beforeCommit?: (note: Note, signal: AbortSignal) => void | Promise<void>;",
      "}",
      "",
      "export function createPostgresNotesRepository(options: PostgresNotesRepositoryOptions): NotesRepository {",
      "  return createPostgresAdapter(options);",
      "}",
    );
  }
  return source(lines);
}

function notesModuleFacade(postgres, ports, runtimeExports) {
  return source([
    "export type { NotesModuleOptions } from \"./notes-module.types.ts\";",
    `export type { CreateNoteRecord, CreateNoteResult, NotesRepository } from "./application/${ports}notes-repository.types.ts";`,
    "export type { Note } from \"./domain/note.types.ts\";",
    `export { PersistenceUnavailableError } from "./application/${ports}notes-repository.ts";`,
    "export { IdempotencyConflictError, InvalidNoteError, RequestAbortedError } from \"./domain/note.ts\";",
    "export { createMemoryNotesRepository } from \"./composition/repository.ts\";",
    ...(postgres ? ["export { createPostgresNotesRepository } from \"./composition/repository.ts\";"] : []),
    ...runtimeHandlerFacadeExports(runtimeExports),
  ]);
}

function notesModuleHttpEntry() {
  return source(["export { default } from \"./composition/fastify-plugin.ts\";"]);
}

function healthPlugin(publicEntry) {
  return source([
    "import type { FastifyPluginAsync } from \"fastify\";",
    "import type { JsonSchemaToTsProvider } from \"@fastify/type-provider-json-schema-to-ts\";",
    `import type { NotesRepository } from "../../modules/notes/${publicEntry}";`,
    "",
    "interface HealthPluginOptions {",
    "  repository: Pick<NotesRepository, \"ready\">;",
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
    "const healthPlugin: FastifyPluginAsync<HealthPluginOptions> = async (app, options) => {",
    "  const typedApp = app.withTypeProvider<JsonSchemaToTsProvider>();",
    "  typedApp.get(\"/health\", { schema: { response: { 200: healthResponse } } }, async () => ({ status: \"ok\" as const }));",
    "  typedApp.get(\"/ready\", { schema: { response: { 200: readyResponse, 503: errorResponse } } }, async (_request, reply) => {",
    "    try {",
    "      await options.repository.ready();",
    "      return { status: \"ready\" as const };",
    "    } catch {",
    "      return reply.code(503).send({ code: \"DEPENDENCY_UNAVAILABLE\", message: \"The service is not ready.\" });",
    "    }",
    "  });",
    "};",
    "",
    "export default healthPlugin;",
  ]);
}

function buildAppSource(selection, extraModules, publicEntry) {
  const auth = selection.integrations.auth;
  const integrations = selection.integrations;
  const imports = [
    "import Fastify, { type FastifyInstance, type FastifyServerOptions } from \"fastify\";",
    "import type { JsonSchemaToTsProvider } from \"@fastify/type-provider-json-schema-to-ts\";",
    "import type { ErrorDto } from \"@example/contracts/v1\";",
    ...extraModules.map((id, index) => `import registerModule${index} from "../../modules/${id}/register-http.ts";`),
    `import registerNotesModule from "../../modules/notes/register-http.ts";`,
    `import { createMemoryNotesRepository, IdempotencyConflictError, InvalidNoteError, PersistenceUnavailableError, type NotesRepository } from "../../modules/notes/${publicEntry}";`,
    "import healthPlugin from \"../plugins/health.ts\";",
  ];
  if (selection.persistence === "postgres") {
    imports.push(`import { createPostgresNotesRepository } from "../../modules/notes/${publicEntry}";`);
  }
  if (integrations.auth) imports.push("import fastifyJwt from \"@fastify/jwt\";");
  if (integrations.cors) imports.push("import fastifyCors from \"@fastify/cors\";");
  if (integrations.rateLimit) imports.push("import fastifyRateLimit from \"@fastify/rate-limit\";");
  if (integrations.headers) imports.push("import fastifyHelmet from \"@fastify/helmet\";");
  if (integrations.multipart) imports.push("import fastifyMultipart from \"@fastify/multipart\";");
  if (integrations.openapi) imports.push("import fastifySwagger from \"@fastify/swagger\";");

  const pluginRegistration = [];
  if (integrations.cors) {
    pluginRegistration.push(
      "  app.register(fastifyCors, { origin: corsOrigin, credentials: false });",
      "  app.addHook(\"onRequest\", async (request, reply) => {",
      "    const origin = request.headers.origin;",
      "    if (origin !== undefined && origin !== corsOrigin) {",
      "      return reply.code(403).send({ code: \"CORS_ORIGIN_DENIED\", message: \"The request origin is not allowed.\" });",
      "    }",
      "  });",
    );
  }
  if (integrations.rateLimit) {
    pluginRegistration.push(
      "  app.register(fastifyRateLimit, {",
      "    max: options.rateLimit?.max ?? 100,",
      "    timeWindow: options.rateLimit?.timeWindow ?? \"1 minute\",",
      "    errorResponseBuilder: () => ({ statusCode: 429, code: \"RATE_LIMITED\", message: \"Too many requests.\" }),",
      "  });",
    );
  }
  if (integrations.headers) pluginRegistration.push("  app.register(fastifyHelmet);");
  if (integrations.multipart) {
    pluginRegistration.push(
      "  app.register(fastifyMultipart, {",
      "    throwFileSizeLimit: true,",
      "    limits: { fileSize: 1_048_576, files: 1, fields: 10, parts: 11, fieldSize: 16_384, fieldNameSize: 100 },",
      "  });",
    );
  }
  if (integrations.openapi) {
    pluginRegistration.push(
      "  app.register(fastifySwagger, {",
      "    openapi: {",
      "      info: { title: \"Example API\", version: \"1.0.0\" },",
      "      components: {",
      "        securitySchemes: { bearerAuth: { type: \"http\", scheme: \"bearer\" } },",
      "      },",
      "    },",
      "  });",
    );
  }

  const options = [
    "interface AppOptions {",
    "  repository?: NotesRepository;",
    ...(integrations.openapi ? ["  routeObserver?: (route: unknown) => void;"] : []),
    "  environment?: NodeJS.ProcessEnv;",
    "  logger?: FastifyServerOptions[\"logger\"];",
    "  rateLimit?: { max?: number; timeWindow?: number | string };",
    "  bodyLimit?: number;",
    "}",
    "",
    "const LOGGER_REDACTIONS = [",
    "  \"req.headers.authorization\",",
    "  \"req.headers.cookie\",",
    "  \"req.headers.x-api-key\",",
    "  \"*.password\",",
    "  \"*.token\",",
    "  \"*.secret\",",
    "  \"*.connectionString\",",
    "];",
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
    "function requiredSecret(environment: NodeJS.ProcessEnv): string {",
    "  const secret = environment.JWT_SECRET;",
    "  if (typeof secret !== \"string\" || Buffer.byteLength(secret, \"utf8\") < 32) {",
    "    throw new TypeError(\"JWT_SECRET must contain at least 32 bytes when authentication is enabled.\");",
    "  }",
    "  return secret;",
    "}",
    "",
    "function requiredCorsOrigin(environment: NodeJS.ProcessEnv): string {",
    "  const origin = environment.CORS_ORIGIN;",
    "  if (typeof origin !== \"string\" || origin.length === 0) {",
    "    throw new TypeError(\"CORS_ORIGIN is required when CORS is enabled.\");",
    "  }",
    "  try {",
    "    const parsed = new URL(origin);",
    "    if (![\"http:\", \"https:\"].includes(parsed.protocol) || parsed.origin !== origin || parsed.username || parsed.password) {",
    "      throw new TypeError();",
    "    }",
    "  } catch {",
    "    throw new TypeError(\"CORS_ORIGIN must be one explicit HTTP or HTTPS origin.\");",
    "  }",
    "  return origin;",
    "}",
  ];
  const openApiRoute = integrations.openapi ? [
    "  app.get(\"/openapi.json\", { schema: { hide: true } }, async () => app.swagger());",
  ] : [];
  const notesRegistration = auth ? [
    "  app.register(async function authenticatedNotesScope(scope: FastifyInstance) {",
    "    await scope.register(fastifyJwt, { secret: jwtSecret });",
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
    "    await scope.register(registerNotesModule, { repository });",
    "  });",
  ] : [
    "  app.register(registerNotesModule, { repository });",
  ];
  const repositorySetup = selection.persistence === "postgres" ? [
    "  const repository = options.repository ?? (() => {",
    "    const databaseUrl = environment.DATABASE_URL;",
    "    if (typeof databaseUrl !== \"string\" || databaseUrl.length === 0) {",
    "      throw new TypeError(\"DATABASE_URL is required for PostgreSQL persistence.\");",
    "    }",
    "    let parsedDatabaseUrl: URL;",
    "    try { parsedDatabaseUrl = new URL(databaseUrl); } catch { throw new TypeError(\"DATABASE_URL must be a valid PostgreSQL URL.\"); }",
    "    if (![\"postgres:\", \"postgresql:\"].includes(parsedDatabaseUrl.protocol)) {",
    "      throw new TypeError(\"DATABASE_URL must use the PostgreSQL protocol.\");",
    "    }",
    "    return createPostgresNotesRepository({ connectionString: databaseUrl });",
    "  })();",
  ] : ["  const repository = options.repository ?? createMemoryNotesRepository();"];

  return source([
    ...imports,
    "",
    ...options,
    "",
    "export function buildApp(options: AppOptions = {}): FastifyInstance {",
    "  const environment = options.environment ?? process.env;",
    "  const bodyLimit = options.bodyLimit ?? 1_048_576;",
    "  if (!Number.isSafeInteger(bodyLimit) || bodyLimit < 1) throw new TypeError(\"bodyLimit must be a positive safe integer.\");",
    auth ? "  const jwtSecret = requiredSecret(environment);" : "",
    integrations.cors ? "  const corsOrigin = requiredCorsOrigin(environment);" : "",
    integrations.logger ? [
      "  const configuredLogger = options.logger && typeof options.logger === \"object\" ? options.logger : {};",
      "  const logger = {",
      "    ...configuredLogger,",
      "    level: environment.LOG_LEVEL ?? configuredLogger.level ?? \"info\",",
      "    redact: { paths: LOGGER_REDACTIONS, censor: \"[Redacted]\" },",
      "  };",
    ].join("\n") : "  const logger = false;",
    `  const app = Fastify({ bodyLimit, logger,${selection.exposeHeadRoutes ? "" : " exposeHeadRoutes: false,"} ajv: { customOptions: { removeAdditional: false } } }).withTypeProvider<JsonSchemaToTsProvider>();`,
    ...(integrations.openapi ? ["  app.addHook(\"onRoute\", (route) => options.routeObserver?.(route));"] : []),
    ...repositorySetup,
    "  app.decorate(\"notesRepository\", repository);",
    "  app.decorateRequest(\"tenantId\", null);",
    "  app.addHook(\"onClose\", async () => repository.close());",
    "  app.addHook(\"onRequest\", async (request) => {",
    "    const header = request.headers[\"x-tenant-id\"];",
    "    request.tenantId = header === undefined ? \"public\" : validTenantId(header) ? header : null;",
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
    ...pluginRegistration,
    "  app.register(healthPlugin, { repository });",
    ...openApiRoute,
    ...notesRegistration,
    ...extraModules.map((_, index) => `  app.register(registerModule${index});`),
    "  return app;",
    "}",
  ].filter((line) => line !== ""));
}

function bootstrapSource(architecture, filename) {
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

function openApiExportSource(selection, publicEntry) {
  return source([
    'import { writeFile } from "node:fs/promises";',
    'import { resolve } from "node:path";',
    '',
    'import { buildApp } from "../app/assembly/build-app.js";',
    `import { createMemoryNotesRepository } from "../modules/notes/${publicEntry.replace(/\.ts$/, ".js")}";`,
    '',
    'const environment = {',
    '  ...process.env,',
    ...(selection.integrations.auth ? ['  JWT_SECRET: process.env.JWT_SECRET ?? "repoatlas-openapi-export-placeholder-secret-32-bytes",'] : []),
    ...(selection.integrations.cors ? ['  CORS_ORIGIN: process.env.CORS_ORIGIN ?? "http://localhost:3000",'] : []),
    '};',
    'const app = buildApp({ repository: createMemoryNotesRepository(), environment });',
    'const outputPath = resolve(process.cwd(), "openapi.json");',
    '',
    'try {',
    '  await app.ready();',
    '  const document = app.swagger();',
    '  if (!document || typeof document !== "object" || !document.paths) {',
    '    throw new Error("Fastify did not produce an OpenAPI paths document.");',
    '  }',
    '  await writeFile(outputPath, `${JSON.stringify(document, null, 2)}\\n`, { encoding: "utf8" });',
    '  process.stdout.write(`Wrote ${outputPath}\\n`);',
    '} finally {',
    '  await app.close();',
    '}',
  ]);
}

/** Render the API application boundary and persistence adapters for the system seed. */
export function createSystemServerRuntime(design, architecture = { entries: { public: "index.ts" }, modules: { notes: { portsAndAdapters: true } } }, fastifyModules) {
  const { entries: architectureEntries, modules } = architecture;
  const publicEntry = architectureEntries.public;
  const extraModules = Object.keys(modules).filter((id) => id !== "notes");
  const httpModules = extraModules.filter((id) => !fastifyModules || Object.hasOwn(fastifyModules, id));
  const layout = serverModuleLayout(modules.notes.portsAndAdapters);
  const { ports, adapters } = layout;
  const selection = resolveDesign(design);
  const dependencies = dependencyContributions(selection);
  const notesRuntime = backgroundModuleExports(architecture, "notes");
  const main = "src/app/bootstrap/main.ts";
  const entries = [
    ...extraModules.flatMap((id, index) => serverModuleFiles(API_ROOT, id, index, { example: false, publicEntry,
      runtimeExports: backgroundModuleExports(architecture, id), httpRegistration: httpModules.includes(id) })),
    file(`${NOTE_MODULE}/domain/note.ts`, renderDomainNoteSource()),
    file(`${NOTE_MODULE}/domain/note.types.ts`, renderDomainNoteTypesSource()),
    file(`${NOTE_MODULE}/application/${ports}notes-repository.ts`, renderRepositoryPortSource()),
    file(`${NOTE_MODULE}/application/${ports}notes-repository.types.ts`, renderRepositoryPortTypesSource(layout)),
    file(`${NOTE_MODULE}/application/use-cases/create-note.ts`, renderCreateNoteUseCaseSource(layout)),
    file(`${NOTE_MODULE}/application/use-cases/create-note.types.ts`, renderCreateNoteCommandTypesSource()),
    file(`${NOTE_MODULE}/application/use-cases/list-notes.ts`, renderListNotesUseCaseSource(layout)),
    file(`${NOTE_MODULE}/presentation/mappers/note-dto-mapper.ts`, renderNoteDtoMapperSource()),
    file(`${NOTE_MODULE}/presentation/http/notes-routes.ts`, notesRoutes(selection.integrations.auth, ports)),
    file(`${NOTE_MODULE}/infrastructure/${adapters}in-memory-notes-repository.ts`, renderMemoryRepositorySource(layout)),
    file(`${NOTE_MODULE}/composition/fastify-plugin.ts`, notesComposition(ports)),
    file(`${NOTE_MODULE}/notes-module.types.ts`, notesModuleTypes(ports)),
    file(`${NOTE_MODULE}/composition/repository.ts`, notesRepositoryFactory(selection.persistence === "postgres", ports, adapters)),
    file(`${NOTE_MODULE}/${publicEntry}`, notesModuleFacade(selection.persistence === "postgres", ports, notesRuntime)),
    file(`${NOTE_MODULE}/register-http.ts`, notesModuleHttpEntry()),
    file(`${API_ROOT}/src/app/assembly/fastify.types.d.ts`, fastifyTypes(selection.integrations.auth, publicEntry)),
    file(`${API_ROOT}/src/app/plugins/health.ts`, healthPlugin(publicEntry)),
    file(`${API_ROOT}/src/app/assembly/build-app.ts`, buildAppSource(selection, httpModules, publicEntry)),
    file(`${API_ROOT}/${main}`, bootstrapSource(architecture, main)),
    ...(selection.integrations.openapi ? [file(`${API_ROOT}/src/scripts/export-openapi.ts`, openApiExportSource(selection, publicEntry))] : []),
    ...backgroundProcessFiles(architecture).filter((file) => file !== main)
      .map((filename) => file(`${API_ROOT}/${filename}`, renderBackgroundProcess(architecture, filename))),
    ...createBackgroundRuntimeEntries(API_ROOT, architecture),
    ...createBackgroundHandlerEntries(API_ROOT, architecture),
    file(`${API_ROOT}/tests/support/notes-repository-contract.ts`, renderRepositoryContractTestsSource(selection.persistence === "postgres", publicEntry)),
    file(`${API_ROOT}/tests/integration/notes-api.integration.test.ts`, renderNotesTestsSource(selection, publicEntry)),
  ];
  if (selection.persistence === "postgres") {
    entries.push(
      file(`${NOTE_MODULE}/infrastructure/${adapters}postgres-notes-repository.ts`, renderPostgresRepositorySource(layout)),
      file(`${API_ROOT}/migrations/001-notes.sql`, renderMigrationSqlSource()),
      file(`${API_ROOT}/scripts/migrate.ts`, renderMigrationScriptSource()),
      file(`${API_ROOT}/tests/integration/postgres-repository.integration.test.ts`, renderPostgresContractTestsSource(publicEntry)),
    );
  }
  return { entries, ...dependencies };
}
