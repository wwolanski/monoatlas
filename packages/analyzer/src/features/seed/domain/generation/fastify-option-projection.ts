import { systemIntegrationCatalog } from "#src/features/architecture/catalogs.js";
import type { FastifyRuntimeOptions } from "#src/features/architecture/index.js";
import { standaloneRateLimitBehaviorTest } from "#src/features/seed/domain/generation/http-rate-limit-test.js";

interface FastifyProjection {
  dependencies: Record<string, string>;
  imports: string[];
  setup: string[];
  registrations: string[];
  openapiExport: FastifyRuntimeOptions["openapiExport"];
  openapiPublication: FastifyRuntimeOptions["openapiPublication"];
  testFixtures: { environment: Record<string, string>; rateLimit: string };
}

const integrationForOption = {
  cors: "cors",
  rateLimit: "rateLimit",
  helmet: "headers",
  multipart: "multipart",
  jwt: "auth",
  openapiExport: "openapi",
  openapiPublication: "openapi",
};

const moduleForOption = {
  cors: "fastifyCors",
  rateLimit: "fastifyRateLimit",
  helmet: "fastifyHelmet",
  multipart: "fastifyMultipart",
  jwt: "fastifyJwt",
  openapiExport: "fastifySwagger",
  openapiPublication: "fastifySwagger",
};

const packageForOption = {
  cors: "@fastify/cors",
  rateLimit: "@fastify/rate-limit",
  helmet: "@fastify/helmet",
  multipart: "@fastify/multipart",
  jwt: "@fastify/jwt",
  openapiExport: "@fastify/swagger",
  openapiPublication: "@fastify/swagger",
};

function enabled(options: Partial<FastifyRuntimeOptions>, option: keyof FastifyRuntimeOptions) {
  return options?.[option] !== null && options?.[option] !== undefined && options?.[option] !== false;
}

/** Local inputs for code generation and behavior probes that do not start a deployed server. */
export function projectFastifyTestEnvironment(options: Partial<FastifyRuntimeOptions>): { [x: string]: string; } {
  return {
    ...(options?.cors && "env" in options.cors.origin && options.cors.origin.env ? { [options.cors.origin.env]: "https://client.example.test" } : {}),
    ...(options?.jwt ? { [options.jwt.secretEnv]: "0123456789abcdef0123456789abcdef" } : {}),
  };
}

/** Projects the resolved HTTP options into deterministic package and factory contributions. */
export function projectFastifyOptions(options: Partial<FastifyRuntimeOptions> = {}, { environmentExpression = "process.env" } = {}): FastifyProjection {
  const active = (Object.keys(integrationForOption) as (keyof FastifyRuntimeOptions)[]).filter((option) => enabled(options, option));
  const dependencies = Object.fromEntries(active.map((option): [string, string] => {
    const packageName = packageForOption[option];
    const integration = integrationForOption[option];
    return [packageName, (systemIntegrationCatalog.integrations[integration as keyof typeof systemIntegrationCatalog.integrations].dependencies as Record<string, string>)[packageName]];
  }).sort(([left], [right]) => left.localeCompare(right)));
  const imports = [...new Set(active.map((option) => `import ${moduleForOption[option]} from "${packageForOption[option]}";`))];
  const setup = [];
  const registrations = [];

  if (enabled(options, "rateLimit")) {
    const { max, timeWindowMs } = options.rateLimit!;
    registrations.push(
      "  app.register(fastifyRateLimit, {",
      `    max: ${max},`,
      `    timeWindow: ${timeWindowMs},`,
      "    errorResponseBuilder: () => ({ statusCode: 429, code: \"RATE_LIMITED\", message: \"Too many requests.\" }),",
      "  });",
    );
  }
  if (enabled(options, "cors")) {
    const { origin, credentials, rejectInvalidOrigin } = options.cors!;
    const originValue = "value" in origin ? JSON.stringify(origin.value) : "allowedOrigin";
    if ("env" in origin && origin.env) setup.push(
      `  const allowedOrigin = ${environmentExpression}.${origin.env};`,
      `  if (typeof allowedOrigin !== "string" || allowedOrigin.length === 0) throw new TypeError("${origin.env} is required when CORS is enabled.");`,
      "  let parsedCorsOrigin;",
      "  try { parsedCorsOrigin = new URL(allowedOrigin); } catch { throw new TypeError(\"CORS origin must be a valid HTTP or HTTPS origin.\"); }",
      "  if (![\"http:\", \"https:\"].includes(parsedCorsOrigin.protocol) || parsedCorsOrigin.origin !== allowedOrigin || parsedCorsOrigin.username || parsedCorsOrigin.password) throw new TypeError(\"CORS origin must be one explicit HTTP or HTTPS origin.\");",
    );
    registrations.push(`  app.register(fastifyCors, { origin: ${originValue}, credentials: ${credentials} });`);
    if (rejectInvalidOrigin) {
      registrations.push(
        "  app.addHook(\"onRequest\", async (request, reply) => {",
        `    if (request.headers.origin !== undefined && request.headers.origin !== ${originValue}) {`,
        "      return reply.code(403).send({ code: \"CORS_ORIGIN_DENIED\", message: \"The request origin is not allowed.\" });",
        "    }",
        "  });",
      );
    }
  }
  if (enabled(options, "helmet")) registrations.push("  app.register(fastifyHelmet);");
  if (enabled(options, "multipart")) {
    const { fileSize, files, fields, parts, fieldSize, fieldNameSize, throwFileSizeLimit } = options.multipart!;
    registrations.push(
      "  app.register(fastifyMultipart, {",
      `    throwFileSizeLimit: ${throwFileSizeLimit},`,
      `    limits: { fileSize: ${fileSize}, files: ${files}, fields: ${fields}, parts: ${parts}, fieldSize: ${fieldSize}, fieldNameSize: ${fieldNameSize} },`,
      "  });",
    );
  }
  if (enabled(options, "jwt")) {
    setup.push(
      `  const jwtSecret = ${environmentExpression}.${options.jwt!.secretEnv};`,
      `  if (typeof jwtSecret !== "string" || Buffer.byteLength(jwtSecret, "utf8") < 32) throw new TypeError("${options.jwt!.secretEnv} must contain at least 32 bytes when JWT verification is enabled.");`,
    );
    registrations.push("  app.register(fastifyJwt, { secret: jwtSecret });");
  }
  if (enabled(options, "openapiExport") || enabled(options, "openapiPublication")) {
    registrations.push(
      "  app.register(fastifySwagger, {",
      `    openapi: { openapi: "3.0.3", info: { title: "API", version: "1.0.0" }${enabled(options, "jwt") ? ', components: { securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } } }' : ""} },`,
      "  });",
    );
  }
  if (enabled(options, "openapiPublication")) {
    registrations.push(`  app.get(${JSON.stringify(options.openapiPublication!.route)}, { schema: { hide: true } }, async () => app.swagger());`);
  }

  return { dependencies, imports, setup, registrations, openapiExport: options.openapiExport ?? null,
    openapiPublication: options.openapiPublication ?? null,
    testFixtures: { environment: projectFastifyTestEnvironment(options), rateLimit: standaloneRateLimitBehaviorTest(options.rateLimit) } };
}
