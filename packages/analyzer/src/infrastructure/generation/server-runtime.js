import { CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER } from "#src/domain/architecture/consumer-typescript.js";
import { materializeRepositoryConfig, materializeRepositoryTooling } from "#src/domain/architecture/repository-configuration.js";
import { repositoryToolingFields } from "#src/domain/architecture/repository-model-schema.js";
import { REPOSITORY_AGENT_GUIDE } from "#src/infrastructure/generation/agent-guide.js";
import { generatedTestSuite, generatedTestingSystem } from "#src/infrastructure/generation/testing-system-seed.js";
import runtimeCatalog from "#src/domain/architecture/server-runtime-catalog.json" with { type: "json" };

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const generatedEntry = (path, content) => ({
  kind: "file",
  path,
  content,
  technical: true,
  reason: { code: "server-seed", message: `Generated Node server project file ${path}.` },
});

function rootManifest(design, packageName) {
  const script = (name) => `npm run ${name} --workspace ${packageName}`;
  const scripts = Object.fromEntries(["build", "dev", "start", "test", "typecheck"].map((name) => [name, script(name)]));
  return {
    name: `repoatlas-${design.applicationId}-workspace`,
    version: "1.0.0",
    private: true,
    type: "module",
    workspaces: [design.root],
    scripts: { ...scripts, knip: "knip --config .repoatlas/knip.json" },
    devDependencies: { ...runtimeCatalog.rootDevDependencies, [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER },
    engines: { node: runtimeCatalog.node.engines },
  };
}

function serverManifest(design, packageName) {
  const dependencies = { ...runtimeCatalog.dependencies };
  if (design.registration === "autoload") Object.assign(dependencies, runtimeCatalog.optionalDependencies);
  return {
    name: packageName,
    version: "1.0.0",
    private: true,
    type: "module",
    exports: { ".": "./dist/src/app/assembly/build-app.js", "./bootstrap": "./dist/src/app/bootstrap/main.js" },
    engines: { node: runtimeCatalog.node.engines },
    scripts: {
      build: "tsc -p tsconfig.build.json",
      dev: "node --env-file-if-exists=.env --import tsx --watch src/app/bootstrap/main.ts",
      start: "node --env-file-if-exists=.env dist/src/app/bootstrap/main.js",
      test: "node --env-file-if-exists=.env --import tsx --test \"tests/**/*.integration.test.ts\"",
      typecheck: "tsc --noEmit -p tsconfig.json",
    },
    dependencies,
    devDependencies: { ...runtimeCatalog.devDependencies, [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER },
  };
}

function serverConfig(design, architecture) {
  const root = design.root;
  const paths = {
    source: `${root}/src`,
    features: null,
    packages: null,
    tests: `${root}/tests`,
    tsconfig: `${root}/tsconfig.json`,
  };
  const materialized = materializeRepositoryTooling({
    paths,
    typescript: { projects: [paths.tsconfig], lintProject: paths.tsconfig },
    testing: { roots: [{ path: `${root}/tests`, ownership: "external" }] },
    tools: {
      eslint: { enabled: false },
      typecheck: { enabled: true, projects: [paths.tsconfig] },
      knip: { enabled: true, config: ".repoatlas/knip.json", project: paths.tsconfig },
    },
  });
  const config = materializeRepositoryConfig({
    workspaces: { [design.applicationId]: { root, manifest: `${root}/package.json` } },
    applications: {
      [design.applicationId]: {
        workspaceId: design.applicationId,
        profile: { id: "node-server", version: 1 },
        units: design.units,
        architecture,
        testing: { runner: "node-test", environment: "node", files: ["tests/**/*.integration.test.ts"] },
        scaffolding: null,
        rules: {},
      },
    },
    packages: {},
    unmanaged: {},
    tooling: Object.fromEntries(repositoryToolingFields.map((field) => [field, materialized[field]])),
  });
  config.testingSystem = generatedTestingSystem(config, [generatedTestSuite({
    id: `${design.applicationId}-integration`, owner: `application:${design.applicationId}`, kind: "integration",
    runner: "node-test", runnerVersion: runtimeCatalog.node.reference, cwd: root,
    files: ["tests/**/*.integration.test.ts"], environment: "node",
  })]);
  return config;
}

function knipConfig(design, architecture) {
  const autoloadEntries = design.registration === "autoload"
    ? architecture.fastify.autoloadEntries
    : [];
  const moduleConfig = {
    entry: ["src/app/bootstrap/main.ts", "tests/**/*.integration.test.ts", ...autoloadEntries],
    project: ["src/**/*.ts", "tests/**/*.ts"],
  };
  return {
    $schema: "https://unpkg.com/knip@6/schema.json",
    workspaces: { [design.root]: moduleConfig },
  };
}

function tsconfig() {
  return {
    $schema: "https://json.schemastore.org/tsconfig",
    compilerOptions: {
      target: "ES2022",
      lib: ["ES2023"],
      module: "NodeNext",
      moduleResolution: "NodeNext",
      types: ["node"],
      rootDir: ".",
      outDir: "dist",
      noEmit: true,
      strict: true,
      exactOptionalPropertyTypes: true,
      noUncheckedIndexedAccess: true,
      noImplicitOverride: true,
      verbatimModuleSyntax: true,
      allowImportingTsExtensions: true,
      rewriteRelativeImportExtensions: true,
      moduleDetection: "force",
      skipLibCheck: true,
      esModuleInterop: true,
    },
    include: ["src/**/*.ts", "tests/**/*.ts"],
    exclude: ["node_modules/**", "dist/**"],
  };
}

function buildTsconfig() {
  return {
    extends: "./tsconfig.json",
    compilerOptions: { outDir: "dist", noEmit: false, sourceMap: true },
    include: ["src/**/*.ts"],
    exclude: ["tests/**/*.ts", "node_modules/**", "dist/**"],
  };
}

function bootstrapSource() {
  return String.raw`import { pathToFileURL } from "node:url";

import { buildApp } from "../assembly/build-app.ts";

export interface RuntimeConfig {
  host: string;
  port: number;
}

export function readRuntimeConfig(environment: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const host = environment.HOST ?? "127.0.0.1";
  if (host.length === 0 || host.trim() !== host || /\s/.test(host)) {
    throw new TypeError("HOST must be a non-empty host name or address without whitespace.");
  }
  const rawPort = environment.PORT ?? "3000";
  if (!/^\d+$/.test(rawPort)) throw new TypeError("PORT must be an integer between 1 and 65535.");
  const port = Number(rawPort);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new TypeError("PORT must be an integer between 1 and 65535.");
  }
  return { host, port };
}

export async function startServer(config: RuntimeConfig = readRuntimeConfig()) {
  const app = buildApp();
  try {
    await app.listen(config);
  } catch (error) {
    await app.close();
    throw error;
  }

  let closing: Promise<void> | undefined;
  const removeSignalHandlers = () => {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  };
  const close = () => {
    closing ??= app.close().finally(removeSignalHandlers);
    return closing;
  };
  const onSignal = () => {
    void close().catch((error: unknown) => {
      console.error("Server shutdown failed.", error);
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  return { app, close };
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    await startServer(readRuntimeConfig(process.env));
  } catch (error) {
    console.error("Server startup failed.", error);
    process.exitCode = 1;
  }
}
`;
}

function healthSource() {
  return String.raw`import type { FastifyInstance } from "fastify";
import type { JsonSchemaToTsProvider } from "@fastify/type-provider-json-schema-to-ts";

const healthResponse = {
  type: "object",
  properties: { status: { type: "string", const: "ok" } },
  required: ["status"],
  additionalProperties: false,
} as const;

const healthSchema = { response: { 200: healthResponse } } as const;

export default async function healthPlugin(app: FastifyInstance): Promise<void> {
  const typedApp = app.withTypeProvider<JsonSchemaToTsProvider>();
  typedApp.get("/health", { schema: healthSchema }, async () => ({ status: "ok" as const }));
}
`;
}

function appAssemblySource(design) {
  const imports = [];
  if (design.registration === "autoload") {
    imports.push(
      `import autoload from "@fastify/autoload";`,
      `import path from "node:path";`,
      `import { fileURLToPath } from "node:url";`,
    );
    return `${imports.join("\n")}\nimport type { FastifyInstance } from "fastify";\n\n` +
      String.raw`const assemblyDirectory = path.dirname(fileURLToPath(import.meta.url));

export default async function registerApplication(app: FastifyInstance): Promise<void> {
  await app.register(autoload, {
    dir: path.resolve(assemblyDirectory, "../plugins"),
    dirNameRoutePrefix: false,
    scriptPattern: /\.(?:[cm]?js|ts)$/,
  });
` + (design.units.length ? String.raw`  await app.register(autoload, {
    dir: path.resolve(assemblyDirectory, "../../modules"),
    dirNameRoutePrefix: false,
    scriptPattern: /\.(?:[cm]?js|ts)$/,
    matchFilter: (filePath) => /(?:^|[/\\])[^/\\]+[/\\]index\.(?:js|ts)$/.test(filePath),
  });
` : "") + `}\n`;
  }

  imports.push(`import type { FastifyInstance } from "fastify";`,
    `import healthPlugin from "../plugins/health.ts";`);
  design.units.forEach((unit, index) => {
    imports.push(`import registerModule${index} from "../../modules/${unit}/index.ts";`);
  });
  return `${imports.join("\n")}\n\nexport default async function registerApplication(app: FastifyInstance): Promise<void> {\n` +
    `  await app.register(healthPlugin);\n` +
    design.units.map((_unit, index) => `  await app.register(registerModule${index});\n`).join("") +
    `}\n`;
}

function buildAppSource() {
  return String.raw`import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import type { JsonSchemaToTsProvider } from "@fastify/type-provider-json-schema-to-ts";

import registerApplication from "./index.ts";

const DEFAULT_BODY_LIMIT = 1_048_576;

export interface AppOptions {
  bodyLimit?: number;
}

const errorLabels: Record<number, string> = {
  400: "Bad Request",
  404: "Not Found",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
};

function errorStatusCode(value: unknown): number | null {
  if (typeof value !== "object" || value === null || !("statusCode" in value)) return null;
  const statusCode = value.statusCode;
  if (typeof statusCode !== "number" || !Number.isInteger(statusCode) || statusCode < 400 || statusCode > 599) return null;
  return statusCode;
}

function errorMessage(value: unknown): string {
  if (typeof value !== "object" || value === null || !("message" in value) || typeof value.message !== "string") {
    return "Request failed.";
  }
  return value.message;
}

export function buildApp(options: AppOptions = {}): FastifyInstance {
  const bodyLimit = options.bodyLimit ?? DEFAULT_BODY_LIMIT;
  if (!Number.isSafeInteger(bodyLimit) || bodyLimit < 1) {
    throw new TypeError("bodyLimit must be a positive safe integer.");
  }

  const app = Fastify({ bodyLimit, logger: false }).withTypeProvider<JsonSchemaToTsProvider>();
  app.setErrorHandler((error, _request, reply) => {
    const statusCode = errorStatusCode(error) ?? 500;
    const label = errorLabels[statusCode] ?? "Internal Server Error";
    const message = statusCode >= 500 ? "Internal Server Error" : errorMessage(error);
    return reply.code(statusCode).send({ statusCode, error: label, message });
  });
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({
    statusCode: 404,
    error: "Not Found",
    message: "Route not found.",
  }));
  app.register(registerApplication);
  return app;
}
`;
}

function exampleModuleFiles(workspaceRoot, unit) {
  const root = `${workspaceRoot}/src/modules/${unit}`;
  return [
    generatedEntry(`${root}/domain/example-record.ts`, String.raw`export interface ExampleRecord {
  id: string;
  label: string;
}

`),
    generatedEntry(`${root}/application/ports/example-repository.ts`, String.raw`import type { ExampleRecord } from "../../domain/example-record.ts";

export interface ExampleRepository {
  save(record: ExampleRecord): Promise<ExampleRecord>;
}
`),
    generatedEntry(`${root}/application/create-example.ts`, String.raw`import type { ExampleRecord } from "../domain/example-record.ts";
import type { ExampleRepository } from "./ports/example-repository.ts";

export function createExampleUseCase(repository: ExampleRepository) {
  return (record: ExampleRecord): Promise<ExampleRecord> => repository.save(record);
}

export type CreateExample = ReturnType<typeof createExampleUseCase>;
`),
    generatedEntry(`${root}/infrastructure/adapters/in-memory-example-repository.ts`, String.raw`import type { ExampleRecord } from "../../domain/example-record.ts";
import type { ExampleRepository } from "../../application/ports/example-repository.ts";

export class InMemoryExampleRepository implements ExampleRepository {
  readonly #records = new Map<string, ExampleRecord>();

  async save(record: ExampleRecord): Promise<ExampleRecord> {
    const saved = { ...record };
    this.#records.set(saved.id, saved);
    return { ...saved };
  }
}
`),
    generatedEntry(`${root}/presentation/http/example-route.ts`, String.raw`import type { FastifyInstance } from "fastify";
import type { JsonSchemaToTsProvider } from "@fastify/type-provider-json-schema-to-ts";

import type { CreateExample } from "../../application/create-example.ts";

const errorResponse = {
  type: "object",
  properties: {
    statusCode: { type: "integer" },
    error: { type: "string" },
    message: { type: "string" },
  },
  required: ["statusCode", "error", "message"],
  additionalProperties: false,
} as const;

const exampleParams = {
  type: "object",
  properties: { exampleId: { type: "string", minLength: 1 } },
  required: ["exampleId"],
  additionalProperties: false,
} as const;

const exampleQuery = {
  type: "object",
  properties: { dryRun: { type: "boolean" } },
  additionalProperties: false,
} as const;

const exampleBody = {
  type: "object",
  properties: { label: { type: "string", minLength: 1 } },
  required: ["label"],
  additionalProperties: false,
} as const;

const exampleResponse = {
  type: "object",
  properties: { id: { type: "string" }, label: { type: "string" } },
  required: ["id", "label"],
  additionalProperties: false,
} as const;

const exampleSchema = {
  params: exampleParams,
  querystring: exampleQuery,
  body: exampleBody,
  response: {
    201: exampleResponse,
    400: errorResponse,
    413: errorResponse,
    415: errorResponse,
  },
} as const;

export function createExampleRoutePlugin(createExample: CreateExample) {
  return async function exampleRoutes(app: FastifyInstance): Promise<void> {
    const typedApp = app.withTypeProvider<JsonSchemaToTsProvider>();
    typedApp.post("/examples/:exampleId", { schema: exampleSchema }, async (request, reply) => {
      const saved = await createExample({ id: request.params.exampleId, label: request.body.label });
      return reply.code(201).send(saved);
    });
  };
}
`),
    generatedEntry(`${root}/composition/fastify-plugin.ts`, `import type { FastifyInstance } from "fastify";

import { createExampleUseCase } from "../application/create-example.ts";
import { InMemoryExampleRepository } from "../infrastructure/adapters/in-memory-example-repository.ts";
import { createExampleRoutePlugin } from "../presentation/http/example-route.ts";

export default async function registerExampleModule(app: FastifyInstance): Promise<void> {
  const repository = new InMemoryExampleRepository();
  const createExample = createExampleUseCase(repository);
  await app.register(createExampleRoutePlugin(createExample));
}
`),
  ];
}

function modulePlugin(workspaceRoot, unit, index, withExample) {
  if (withExample && index === 0) return null;
  return generatedEntry(`${workspaceRoot}/src/modules/${unit}/composition/fastify-plugin.ts`, `import type { FastifyInstance } from "fastify";

export default async function registerModule${index}(app: FastifyInstance): Promise<void> {
  void app;
}
`);
}

function moduleFacade(workspaceRoot, unit) {
  return generatedEntry(`${workspaceRoot}/src/modules/${unit}/index.ts`, `export { default } from "./composition/fastify-plugin.ts";\n`);
}

function testSource(design) {
  const exampleAssertions = design.example ? String.raw`
test("declared example validates input and returns the module use case result", async (context) => {
  const app = buildApp();
  context.after(() => app.close());

  const invalid = await app.inject({ method: "POST", url: "/examples/record-1", payload: {} });
  assert.equal(invalid.statusCode, 400);
  assert.equal(String(invalid.headers["content-type"] ?? "").split(";")[0], "application/json");
  assert.deepEqual(invalid.json().statusCode, 400);
  assert.match(invalid.json().message, /label/);

  const created = await app.inject({
    method: "POST",
    url: "/examples/record-1?dryRun=false",
    payload: { label: "Example" },
  });
  assert.equal(created.statusCode, 201);
  assert.deepEqual(created.json(), { id: "record-1", label: "Example" });
});
` : "";
  const body = design.example ? "{ type: \"object\", properties: { label: { type: \"string\" } }, required: [\"label\"], additionalProperties: false } as const" :
    "{ type: \"object\", properties: { value: { type: \"string\" } }, required: [\"value\"], additionalProperties: false } as const";
  const requestPayload = design.example ? "{ label: \"12345678901234567890\" }" : "{ value: \"12345678901234567890\" }";
  const url = design.example ? "/examples/probe" : "/__test/validation";
  return String.raw`/*
 * @scenario-id server-runtime-${design.applicationId}
 * @targets application:${design.applicationId}
 * @scenario Serwer udostępnia stabilny kontrakt HTTP i poprawnie zamyka zasoby.
 * @flow Publiczny serwer Fastify → trasy aplikacji → odpowiedź HTTP oraz shutdown.
 * @expect Żądania otrzymują jawne odpowiedzi, a zamknięcie usuwa własne zasoby procesu.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import type { FastifyInstance } from "fastify";
import type { JsonSchemaToTsProvider } from "@fastify/type-provider-json-schema-to-ts";

import { buildApp } from "../../src/app/assembly/build-app.ts";
import { readRuntimeConfig, startServer } from "../../src/app/bootstrap/main.ts";

const app = buildApp();
const bodySchema = ${body};

before(async () => {
  const typedApp = app.withTypeProvider<JsonSchemaToTsProvider>();
  typedApp.post("${url}", { schema: { body: bodySchema } }, async (request) => request.body);
  await app.ready();
});

after(async () => app.close());

test("health endpoint returns a typed JSON response", async () => {
  const response = await app.inject({ method: "GET", url: "/health" });
  assert.equal(response.statusCode, 200);
  assert.equal(String(response.headers["content-type"] ?? "").split(";")[0], "application/json");
  assert.deepEqual(response.json(), { status: "ok" });
});

test("unknown routes use the stable JSON error contract", async () => {
  const response = await app.inject({ method: "GET", url: "/missing" });
  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.json(), { statusCode: 404, error: "Not Found", message: "Route not found." });
});

test("invalid JSON body returns a 400 JSON error", async () => {
  const response = await app.inject({ method: "POST", url: "${url}", payload: {} });
  assert.equal(response.statusCode, 400);
  assert.equal(String(response.headers["content-type"] ?? "").split(";")[0], "application/json");
  assert.equal(response.json().statusCode, 400);
});

test("malformed JSON and unsupported content types return JSON errors", async () => {
  const malformed = await app.inject({ method: "POST", url: "${url}", headers: { "content-type": "application/json" }, payload: "{" });
  assert.equal(malformed.statusCode, 400);
  const unsupported = await app.inject({ method: "POST", url: "${url}", headers: { "content-type": "application/x-unsupported" }, payload: "text" });
  assert.equal(unsupported.statusCode, 415);
  assert.equal(String(unsupported.headers["content-type"] ?? "").split(";")[0], "application/json");
});

test("body limits are isolated between app instances", async (context) => {
  const smallApp = buildApp({ bodyLimit: 16 });
  const largerApp = buildApp({ bodyLimit: 128 });
  context.after(async () => Promise.all([smallApp.close(), largerApp.close()]));
  const registerProbe = (instance: FastifyInstance) => {
    const typedApp = instance.withTypeProvider<JsonSchemaToTsProvider>();
    typedApp.post("/__test/body-limit", { schema: { body: bodySchema } }, async (request) => request.body);
  };
  registerProbe(smallApp);
  registerProbe(largerApp);
  const request = { method: "POST" as const, url: "/__test/body-limit", payload: ${requestPayload} };
  const tooLarge = await smallApp.inject(request);
  const accepted = await largerApp.inject(request);
  assert.equal(tooLarge.statusCode, 413);
  assert.equal(String(tooLarge.headers["content-type"] ?? "").split(";")[0], "application/json");
  assert.equal(accepted.statusCode, 200);
});

test("runtime configuration validates HOST and PORT without opening listeners", () => {
  assert.deepEqual(readRuntimeConfig({}), { host: "127.0.0.1", port: 3000 });
  assert.deepEqual(readRuntimeConfig({ HOST: "0.0.0.0", PORT: "8080" }), { host: "0.0.0.0", port: 8080 });
  assert.throws(() => readRuntimeConfig({ PORT: "0" }), /PORT must be an integer/);
  assert.throws(() => readRuntimeConfig({ PORT: "3.5" }), /PORT must be an integer/);
  assert.throws(() => readRuntimeConfig({ HOST: "bad host" }), /HOST must be/);
});

test("server shutdown removes the signal listeners it owns", async () => {
  const beforeInt = process.listenerCount("SIGINT");
  const beforeTerm = process.listenerCount("SIGTERM");
  const server = await startServer({ host: "127.0.0.1", port: 0 });
  try {
    assert.equal(process.listenerCount("SIGINT"), beforeInt + 1);
    assert.equal(process.listenerCount("SIGTERM"), beforeTerm + 1);
  } finally {
    await server.close();
  }
  assert.equal(process.listenerCount("SIGINT"), beforeInt);
  assert.equal(process.listenerCount("SIGTERM"), beforeTerm);
});
${exampleAssertions}`;
}

function readme(design, packageName) {
  const registration = design.registration === "autoload"
    ? "The app loads the health plugin and declared module assembly plugins with `@fastify/autoload`."
    : "The app registers the health plugin and declared module assembly plugins explicitly.";
  const guidePath = "../".repeat(design.root.split("/").length) + ".repoatlas/AGENTS.md";
  return `# ${design.applicationId} Node server\n\n` +
    `This is a Node.js ${design.applicationId} server using Fastify 5 and TypeScript ESM. The runtime reference is Node v${runtimeCatalog.node.reference}; supported versions: ${runtimeCatalog.node.engines}.\n\n` +
    `- Build: \`npm run build --workspace ${packageName}\`\n` +
    `- Development: \`npm run dev --workspace ${packageName}\`\n` +
    `- Start: \`npm run start --workspace ${packageName}\`\n` +
    `- Tests: \`npm test --workspace ${packageName}\`\n\n` +
    `- Dependency analysis: \`npm run knip\` from the repository root\n\n` +
    `\`repoatlas check\` runs the enabled repository checks. Other commands are listed in the [CLI reference](${guidePath}).\n\n` +
    `${registration}\n\n` +
    `The technical health route is \`GET /health\`. Set \`HOST\` and \`PORT\` in the environment; defaults are \`127.0.0.1\` and \`3000\`. Copy \`.env.example\` to \`.env\` for local development.\n`;
}

/** Render Node-only source and workspace metadata for the server seed design. */
export function createServerRuntime(design, architecture) {
  const root = design.root;
  const packageName = `@repoatlas/${design.applicationId}`;
  const entries = [
    generatedEntry("package.json", json(rootManifest(design, packageName))),
    generatedEntry(".repoatlas/config.yaml", json(serverConfig(design, architecture))),
    generatedEntry(".repoatlas/AGENTS.md", REPOSITORY_AGENT_GUIDE),
    generatedEntry(".repoatlas/knip.json", json(knipConfig(design, architecture))),
    generatedEntry(`${root}/package.json`, json(serverManifest(design, packageName))),
    generatedEntry(`${root}/tsconfig.json`, json(tsconfig())),
    generatedEntry(`${root}/tsconfig.build.json`, json(buildTsconfig())),
    generatedEntry(`${root}/.env.example`, "HOST=127.0.0.1\nPORT=3000\n"),
    generatedEntry(`${root}/.node-version`, `${runtimeCatalog.node.reference}\n`),
    generatedEntry(`${root}/README.md`, readme(design, packageName)),
    generatedEntry(`${root}/src/app/bootstrap/main.ts`, bootstrapSource()),
    generatedEntry(`${root}/src/app/assembly/build-app.ts`, buildAppSource()),
    generatedEntry(`${root}/src/app/assembly/index.ts`, appAssemblySource(design)),
    generatedEntry(`${root}/src/app/plugins/health.ts`, healthSource()),
    generatedEntry(`${root}/tests/integration/server-runtime.integration.test.ts`, testSource(design)),
  ];

  design.units.forEach((unit, index) => {
    entries.push(moduleFacade(root, unit));
    const plugin = modulePlugin(root, unit, index, design.example);
    if (plugin) entries.push(plugin);
    if (design.starters) {
      for (const layer of ["domain", "application", "infrastructure", "composition", "presentation"]) {
        const title = layer[0].toUpperCase() + layer.slice(1);
        entries.push(generatedEntry(`${root}/src/modules/${unit}/${layer}/README.md`,
          `# ${unit} ${title}\n\nPlace ${layer} code owned by this module here.\n`));
      }
    }
  });
  if (design.example) entries.push(...exampleModuleFiles(root, design.units[0]));
  return { entries };
}
