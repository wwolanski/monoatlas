import { serverRuntimeCatalog as runtimeCatalog } from "#src/features/architecture/catalogs.js";
import type { ArchitectureContentKind, ServerArchitectureConfig, FastifyArchitectureConfig, ServerScheduleConfig, ServerWorkersConfig } from "#src/features/architecture/index.js";
import {
  collectPortableDependencies, generatedServerPackageContracts, materializeRepositoryConfig, materializeRepositoryTooling, portableServerScopes,
  projectRepositoryTooling,
} from "#src/features/architecture/index.js";
import {
  CODEGRAPH_GITIGNORE_LINES, CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER,
} from "#src/features/architecture/primitives.js";
import { REPOSITORY_AGENT_GUIDE } from "#src/features/seed/infrastructure/generation/agent-guide.js";
import { authoredRepositoryConfigJson } from "#src/features/seed/infrastructure/generation/authored-repository-config.js";
import { projectFastifyOptions, projectFastifyTestEnvironment } from "#src/features/seed/infrastructure/generation/fastify-option-projection.js";
import type { ServerDesign } from "#src/features/seed/infrastructure/generation/generation-model.js";
import { httpNewClientTestHelper, isolateHttpTestRequests } from "#src/features/seed/infrastructure/generation/http-rate-limit-test.js";
import { relativeSeedPath } from "#src/features/seed/infrastructure/generation/relative-seed-path.js";
import { generatedEntry, serverModuleFiles } from "#src/features/seed/infrastructure/generation/server-module-files.js";
import { serverModuleLayout } from "#src/features/seed/infrastructure/generation/server-module-layout.js";
import { backgroundLauncher, backgroundProcessFiles, backgroundStartup, renderBackgroundProcess } from "#src/features/seed/infrastructure/generation/server-runtime-process.js";
import { workerExampleProducerEntries, workerExampleProducerUnit } from "#src/features/seed/infrastructure/generation/server-runtime-producer.js";
import { generatedTestSuite, generatedTestingSystem } from "#src/features/seed/infrastructure/generation/testing-system-seed.js";

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function rootManifest(design: ServerDesign, packageName: string, architecture: ServerArchitectureConfig) {
  const script = (name: string) => `npm run ${name} --workspace ${packageName}`;
  const scripts = Object.fromEntries(["build", "dev", "start", "test", "typecheck"].map((name) => [name, script(name)]));
  if (architecture.fastify?.options.openapiExport) scripts["openapi:export"] = `npm run build --workspace ${packageName}`;
  return {
    name: `monoatlas-${design.applicationId}-workspace`,
    version: "1.0.0",
    private: true,
    type: "module",
    workspaces: [design.root],
    scripts: { ...scripts, knip: "knip --config .monoatlas/knip.json" },
    devDependencies: { ...runtimeCatalog.rootDevDependencies, [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER },
    engines: { node: runtimeCatalog.node.engines },
  };
}

function serverManifest(design: ServerDesign, packageName: string, architecture: ServerArchitectureConfig) {
  const dependencies = architecture.fastify ? { ...runtimeCatalog.dependencies } : {};
  Object.assign(dependencies, projectFastifyOptions(architecture.fastify?.options).dependencies,
    collectPortableDependencies(portableServerScopes(architecture, design.root)));
  if (architecture.fastify?.registration === "autoload") Object.assign(dependencies, runtimeCatalog.optionalDependencies);
  const devDependencies: Record<string, string> = { ...runtimeCatalog.devDependencies, [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER };
  if (!architecture.fastify) delete devDependencies["@fastify/type-provider-json-schema-to-ts"];
  const scripts: Record<string, string> = {
    build: "tsc -p tsconfig.build.json",
    dev: "node --env-file-if-exists=.env --import tsx --watch src/app/bootstrap/main.ts",
    start: "node --env-file-if-exists=.env dist/src/app/bootstrap/main.js",
    test: "node --env-file-if-exists=.env --import tsx --test \"tests/**/*.integration.test.ts\"",
    typecheck: "tsc --noEmit -p tsconfig.json",
  };
  if (architecture.fastify?.options?.openapiExport) {
    scripts.postbuild = "npm run openapi:export";
    scripts["openapi:export"] = "node dist/src/scripts/export-openapi.js";
  }
  for (const [name, runtime] of [["schedule", architecture.schedule], ["workers", architecture.workers]] as const) {
    const file = runtime?.bootstrap.file;
    if (file && file !== "src/app/bootstrap/main.ts") scripts[`start:${name}`] = `node dist/${file.replace(/\.[cm]?ts$/, ".js")}`;
  }
  return {
    name: packageName,
    version: "1.0.0",
    private: true,
    type: "module",
    exports: { ...(architecture.fastify ? { ".": `./dist/${architecture.fastify.entry.file.replace(/\.ts$/, ".js")}` } : {}),
      "./bootstrap": "./dist/src/app/bootstrap/main.js" },
    engines: { node: runtimeCatalog.node.engines },
    scripts,
    dependencies,
    devDependencies,
  };
}

function serverConfig(design: ServerDesign, architecture: ServerArchitectureConfig, dependencies: Record<string,string>) {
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
      knip: { enabled: true, config: ".monoatlas/knip.json", project: paths.tsconfig },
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
    externalPackages: generatedServerPackageContracts(dependencies),
    packages: {},
    unmanaged: {},
    tooling: projectRepositoryTooling(materialized),
  });
  Object.assign(config, { testingSystem: generatedTestingSystem(config, [generatedTestSuite({
    id: `${design.applicationId}-integration`, owner: `application:${design.applicationId}`, kind: "integration",
    runner: "node-test", runnerVersion: runtimeCatalog.node.reference, cwd: root,
    files: ["tests/**/*.integration.test.ts"], environment: "node",
  })]) });
  return config;
}

function knipConfig(design: ServerDesign, architecture: ServerArchitectureConfig) {
  const autoloadEntries = architecture.fastify?.registration === "autoload"
    ? architecture.fastify?.autoloadEntries ?? []
    : [];
  const moduleConfig = {
    entry: ["src/app/bootstrap/main.ts", ...backgroundProcessFiles(architecture), ...(architecture.fastify?.options?.openapiExport ? ["src/scripts/export-openapi.ts"] : []),
      "tests/**/*.integration.test.ts", ...autoloadEntries],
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

function appFactoryImport(architecture: ServerArchitectureConfig, from: string) {
  const { entry } = architecture.fastify!;
  const binding = entry.export === "buildApp" ? "buildApp" : `${entry.export} as buildApp`;
  return `import { ${binding} } from ${JSON.stringify(relativeSeedPath(from, entry.file))};`;
}

function bootstrapSource(architecture: ServerArchitectureConfig) {
  const background = backgroundStartup(architecture, "src/app/bootstrap/main.ts", "startServer");
  const runtimeImports = [
    ...(architecture.fastify ? [appFactoryImport(architecture, "src/app/bootstrap/main.ts")] : []),
    ...background.imports,
  ].join("\n");
  const runtimeStartup = background.startup.map((line) => `    ${line}`).join("\n");
  const runtimeListen = architecture.fastify ? "    await app.listen(config);" : "    void config;";
  const runtimeCloseApp = architecture.fastify ? "...(app ? [app.close()] : [])," : "";
  const launch = backgroundLauncher(["startServer(readRuntimeConfig(process.env))", ...background.startupCalls], "src/app/bootstrap/main.ts", background.hasTopLevel);
  return String.raw`import { pathToFileURL } from "node:url";

${runtimeImports}

interface RuntimeConfig {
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

export async function startServer(config: RuntimeConfig = readRuntimeConfig()${architecture.fastify ? ", environment: NodeJS.ProcessEnv = process.env" : ""}) {
  const resources: Array<{ close(): Promise<void> }> = [];
  const app = ${architecture.fastify ? "buildApp({ environment })" : "null"};
  const closeResources = async () => {
    const results = await Promise.allSettled([
${runtimeCloseApp}
      ...resources.map((resource) => resource.close()),
    ]);
    const failures = results.filter((result): result is PromiseRejectedResult => result.status === "rejected").map((result) => result.reason);
    if (failures.length) throw new AggregateError(failures, "Application shutdown failed.");
  };
  try {
${runtimeStartup}
${runtimeListen}
  } catch (error) {
    await closeResources().catch((cleanupError: unknown) => {
      throw new AggregateError([error, cleanupError], "Application startup and cleanup failed.");
    });
    throw error;
  }

  let closing: Promise<void> | undefined;
  const removeSignalHandlers = () => {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  };
  const close = () => {
    closing ??= closeResources().finally(removeSignalHandlers);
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

${background.definitions.join("\n")}
${background.topLevel.join("\n")}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
${launch.map((line) => `  ${line}`).join("\n")}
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

function sharedRuntimeContractFile(workspaceRoot: string, architecture: ServerArchitectureConfig) {
  if (!architecture.schedule && !architecture.workers) return [];
  const sharedRoot = architecture.directories.shared;
  const declarations = [];
  if (architecture.schedule) declarations.push(`export interface ScheduledJob {
  id: string;
  schedule: { everyMs: number } | { time: string; timeZone: string };
  handler: () => Promise<void>;
}

export interface Scheduler {
  schedule(job: ScheduledJob): void | Promise<void>;
  close(): Promise<void>;
}`);
  if (architecture.workers) declarations.push(`export interface QueueMessage {
  id: string;
  text: string;
}

export interface WorkerRegistration {
  id: string;
  queue: string;
  handler: (message: QueueMessage) => Promise<unknown>;
}

export interface WorkerRegistry {
  register(consumer: WorkerRegistration): void | Promise<void>;
}

export interface WorkerRuntime extends WorkerRegistry {
  close(): Promise<void>;
}`);
  return [generatedEntry(`${workspaceRoot}/${sharedRoot}/server-runtime.types.ts`, `${declarations.join("\n\n")}\n`)];
}

function scheduleRuntimeFiles(workspaceRoot: string, configuration: ServerScheduleConfig, architecture: ServerArchitectureConfig) {
  const contractPath = relativeSeedPath(configuration.entry.file, `${architecture.directories.shared}/server-runtime.types.ts`);
  const imports = configuration.jobs.map(({ handler }, index) =>
    `import { ${handler.export} as scheduledHandler${index} } from "${relativeSeedPath(configuration.entry.file, `${architecture.directories.units}/${handler.module}/${architecture.entries.public}`)}";`);
  imports.unshift(`import type { Scheduler } from "${contractPath}";`);
  const registrations = configuration.jobs.map((job, index) =>
    `  await scheduler.schedule({ id: ${JSON.stringify(job.id)}, schedule: ${json(job.schedule).trim()}, handler: scheduledHandler${index} });`).join("\n");
  const registrationExport = `export { registerSchedule as ${configuration.entry.export} };`;
  const adapterContractImport = relativeSeedPath("src/app/infrastructure/in-memory-scheduler.ts", `${architecture.directories.shared}/server-runtime.types.ts`);
  return [
    generatedEntry(`${workspaceRoot}/${configuration.entry.file}`, `${imports.join("\n")}\n\n
async function registerSchedule(scheduler: Scheduler): Promise<void> {
${registrations}
}
\n${registrationExport}
`),
    generatedEntry(`${workspaceRoot}/src/app/infrastructure/in-memory-scheduler.ts`, `import type { Scheduler, ScheduledJob } from "${adapterContractImport}";\n\n

export class InMemoryScheduler implements Scheduler {
  readonly #timers = new Set<NodeJS.Timeout>();
  readonly #lastRun = new Map<string, string>();
  readonly #running = new Map<string, Promise<void>>();
  #closed = false;

  schedule(job: ScheduledJob): void {
    if (this.#closed) throw new Error("The scheduler is closed.");
    const timer = setInterval(() => this.#tick(job), "everyMs" in job.schedule ? job.schedule.everyMs : 30_000);
    this.#timers.add(timer);
  }

  #tick(job: ScheduledJob): void {
    if (this.#closed || this.#running.has(job.id)) return;
    if ("time" in job.schedule) {
      const current = new Date();
      const time = new Intl.DateTimeFormat("en-GB", { timeZone: job.schedule.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(current);
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: job.schedule.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(current);
      const key = day + "T" + time;
      if (time !== job.schedule.time || this.#lastRun.get(job.id) === key) return;
      this.#lastRun.set(job.id, key);
    }
    const running = job.handler().catch((error: unknown) => console.error("Scheduled job failed.", error)).finally(() => {
      this.#running.delete(job.id);
    });
    this.#running.set(job.id, running);
  }

  async close(): Promise<void> {
    this.#closed = true;
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers.clear();
    await Promise.allSettled([...this.#running.values()]);
    this.#running.clear();
    this.#lastRun.clear();
  }
}
`),
  ];
}

function workerRuntimeFiles(workspaceRoot: string, configuration: ServerWorkersConfig, architecture: ServerArchitectureConfig) {
  const contractPath = relativeSeedPath(configuration.entry.file, `${architecture.directories.shared}/server-runtime.types.ts`);
  const imports = configuration.consumers.map(({ handler }, index) =>
    `import { ${handler.export} as workerHandler${index} } from "${relativeSeedPath(configuration.entry.file, `${architecture.directories.units}/${handler.module}/${architecture.entries.public}`)}";`);
  imports.unshift(`import type { WorkerRegistry } from "${contractPath}";`);
  const registrations = configuration.consumers.map((consumer, index) =>
    `  await workers.register({ id: ${JSON.stringify(consumer.id)}, queue: ${JSON.stringify(consumer.queue)}, handler: workerHandler${index} });`).join("\n");
  return [
    generatedEntry(`${workspaceRoot}/${configuration.entry.file}`, `${imports.join("\n")}\n\nasync function registerConfiguredWorkers(workers: WorkerRegistry): Promise<void> {
${registrations}
}
\nexport { registerConfiguredWorkers as ${configuration.entry.export} };
`),
    generatedEntry(`${workspaceRoot}/src/app/infrastructure/in-memory-worker-runtime.ts`, String.raw`import type { QueueMessage, WorkerRegistration, WorkerRuntime } from "../../shared/server-runtime.types.ts";

const MAX_ATTEMPTS = 3;

export class InMemoryWorkerRuntime implements WorkerRuntime {
  readonly #consumers = new Map<string, WorkerRegistration[]>();
  readonly #active = new Set<Promise<unknown[]>>();
  #closed = false;

  register(consumer: WorkerRegistration): void {
    if (this.#closed) throw new Error("The worker runtime is closed.");
    const consumers = this.#consumers.get(consumer.queue) ?? [];
    consumers.push(consumer);
    this.#consumers.set(consumer.queue, consumers);
  }

  async enqueue(queue: string, message: QueueMessage): Promise<unknown[]> {
    if (this.#closed) throw new Error("The worker runtime is closed.");
    const operation = this.#deliver(queue, message);
    this.#active.add(operation);
    try {
      return await operation;
    } finally {
      this.#active.delete(operation);
    }
  }

  async #deliver(queue: string, message: QueueMessage): Promise<unknown[]> {
    const consumers = this.#consumers.get(queue);
    if (!consumers?.length) throw new Error("No worker is registered for queue " + queue + ".");
    const results: unknown[] = [];
    for (const consumer of consumers) {
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        try {
          results.push(await consumer.handler(message));
          break;
        } catch (error) {
          if (attempt === MAX_ATTEMPTS) throw error;
        }
      }
    }
    return results;
  }

  async close(): Promise<void> {
    this.#closed = true;
    await Promise.allSettled([...this.#active]);
    this.#consumers.clear();
  }
}
`),
  ];
}

/** Return the generated registration source for one background mechanism. */
export function projectServerRuntimeRegistration(
  kind: string, workspaceRoot: string, configuration: ServerWorkersConfig | ServerScheduleConfig,
  architecture: ServerArchitectureConfig,
): ReturnType<typeof generatedEntry> | null {
  const entries = kind === "schedule"
    ? scheduleRuntimeFiles(workspaceRoot, configuration as ServerScheduleConfig, architecture)
    : kind === "workers" ? workerRuntimeFiles(workspaceRoot, configuration as ServerWorkersConfig, architecture) : [];
  return entries.find(({ path: file }) => file === `${workspaceRoot}/${configuration.entry.file}`) ?? null;
}

function runtimeHandlerFile(
  workspaceRoot: string, unit: string, scheduled: readonly string[], workers: readonly string[],
  architecture: ServerArchitectureConfig,
) {
  const exports = [...new Set([...scheduled, ...workers])];
  if (!exports.length) return [];
  const declarations = exports.map((name, index) => {
    const localName = `runtimeHandler${index}`;
    if (scheduled.includes(name) && workers.includes(name)) return `export async function ${localName}(message?: unknown): Promise<void> {\n  void message;\n  // Add the business action for the scheduled task or queue message here.\n}`;
    if (workers.includes(name) && name === "handleExampleMessage") return `const completedMessages = new Set<string>();\n\nexport async function ${localName}(message: { id: string; text: string }): Promise<"handled" | "duplicate"> {\n  if (completedMessages.has(message.id)) return "duplicate";\n  completedMessages.add(message.id);\n  // Add the business action for the queue message here.\n  return "handled";\n}`;
    if (workers.includes(name)) return `export async function ${localName}(message: unknown): Promise<void> {\n  void message;\n  // Add the business action for the queue message here.\n}`;
    return `export async function ${localName}(): Promise<void> {\n  // Add the business action for the scheduled task here.\n}`;
  });
  return [generatedEntry(`${workspaceRoot}/${architecture.directories.units}/${unit}/${architecture.layers.application}/runtime-handlers.ts`, `${declarations.join("\n\n")}\n`)];
}

export function createBackgroundRuntimeEntries(
  root: string, architecture: ServerArchitectureConfig,
): { kind: "file"; path: string; content: string; contentKind: ArchitectureContentKind; technical: true; reason: { code: string; message: string; }; }[] {
  return [
    ...sharedRuntimeContractFile(root, architecture),
    ...(architecture.schedule ? scheduleRuntimeFiles(root, architecture.schedule, architecture) : []),
    ...(architecture.workers ? workerRuntimeFiles(root, architecture.workers, architecture) : []),
    ...customWorkerAdapterFile(root, architecture.workers),
  ];
}

export function createBackgroundHandlerEntries(
  root: string, architecture: ServerArchitectureConfig,
): { kind: "file"; path: string; content: string; contentKind: ArchitectureContentKind; technical: true; reason: { code: string; message: string; }; }[] {
  const jobs = architecture.schedule?.jobs ?? [];
  const consumers = architecture.workers?.consumers ?? [];
  return Object.keys(architecture.modules).flatMap((unit) => runtimeHandlerFile(root, unit,
    jobs.filter(({ handler }) => handler.module === unit).map(({ handler }) => handler.export),
    consumers.filter(({ handler }) => handler.module === unit).map(({ handler }) => handler.export), architecture));
}

function customWorkerAdapterFile(workspaceRoot: string, configuration: ServerWorkersConfig | undefined) {
  if (configuration?.adapter?.kind !== "custom") return [];
  const adapterPath = configuration.adapter.file;
  const importPath = relativeSeedPath(adapterPath, "src/app/infrastructure/in-memory-worker-runtime.ts");
  return [generatedEntry(`${workspaceRoot}/${adapterPath}`, `import { InMemoryWorkerRuntime } from "${importPath}";\n\nasync function createConfiguredWorkerAdapter() {\n  return new InMemoryWorkerRuntime();\n}\n\nexport { createConfiguredWorkerAdapter as ${configuration.adapter.export} };\n`)];
}

function appAssemblySource(architecture: ServerArchitectureConfig) {
  const imports = [];
  const registeredModules = Object.keys(architecture.fastify!.modules);
  const hasHealth = architecture.fastify!.routes.some(({ method, url }) => method === "GET" && url === "/health");
  const moduleRegistrationPattern = `/^\\/(?:${registeredModules.join("|")})\\/register-http\\.(?:[cm]?[jt]s)$/`;
  if (architecture.fastify!.registration === "autoload" && (hasHealth || registeredModules.length)) {
    imports.push(
      `import autoload from "@fastify/autoload";`,
      `import path from "node:path";`,
      `import { fileURLToPath } from "node:url";`,
    );
    return `${imports.join("\n")}\nimport type { FastifyInstance } from "fastify";\n\n` +
      String.raw`const assemblyDirectory = path.dirname(fileURLToPath(import.meta.url));
export default async function registerApplication(app: FastifyInstance): Promise<void> {
` + (hasHealth ? String.raw`  await app.register(autoload, {
    dir: path.resolve(assemblyDirectory, "../plugins"),
    dirNameRoutePrefix: false,
    scriptPattern: /\.(?:[cm]?[jt]s)$/,
    indexPattern: /^health\.(?:[cm]?[jt]s)$/,
    maxDepth: 0,
    matchFilter: (filePath) => /^\/health\.(?:[cm]?[jt]s)$/.test(filePath),
  });
` : "") + (registeredModules.length ? String.raw`  await app.register(autoload, {
    dir: path.resolve(assemblyDirectory, "../../modules"),
    dirNameRoutePrefix: false,
    scriptPattern: /\.(?:[cm]?[jt]s)$/,
    indexPattern: /^register-http\.(?:[cm]?[jt]s)$/,
    maxDepth: 1,
    matchFilter: (filePath) => ${moduleRegistrationPattern}.test(filePath),
  });
` : "") + `}\n`;
  }

  imports.push(`import type { FastifyInstance } from "fastify";`);
  if (hasHealth) imports.push(`import healthPlugin from "../plugins/health.ts";`);
  registeredModules.forEach((unit, index) => {
    imports.push(`import registerModule${index} from "../../modules/${unit}/register-http.ts";`);
  });
  return `${imports.join("\n")}\n\nexport default async function registerApplication(app: FastifyInstance): Promise<void> {\n` +
    (hasHealth ? `  await app.register(healthPlugin);\n` : "") +
    registeredModules.map((_unit, index) => `  await app.register(registerModule${index});\n`).join("") +
    `}\n`;
}

function buildAppSource(design: ServerDesign, fastify: FastifyArchitectureConfig, registrations: string, logging: ServerArchitectureConfig["logging"]) {
  const { entry } = fastify;
  const standardExport = entry.export === "buildApp";
  const options = projectFastifyOptions(fastify.options, { environmentExpression: "environment" });
  const logger = logging?.requests ? `{ redact: { paths: ${JSON.stringify(logging.redact)}, censor: "[Redacted]" } }` : "false";
  return String.raw`import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import type { JsonSchemaToTsProvider } from "@fastify/type-provider-json-schema-to-ts";
${options.imports.join("\n")}

import registerApplication from ${JSON.stringify(relativeSeedPath(entry.file, registrations))};

const DEFAULT_BODY_LIMIT = 1_048_576;

interface AppOptions {
  bodyLimit?: number;
  environment?: NodeJS.ProcessEnv;
}

const errorLabels: Record<number, string> = {
  400: "Bad Request",
  404: "Not Found",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
  429: "Too Many Requests",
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

${standardExport ? "export " : ""}function buildApp(options: AppOptions = {}): FastifyInstance {
  const environment = options.environment ?? process.env;
  const bodyLimit = options.bodyLimit ?? DEFAULT_BODY_LIMIT;
  if (!Number.isSafeInteger(bodyLimit) || bodyLimit < 1) {
    throw new TypeError("bodyLimit must be a positive safe integer.");
  }

  const app = Fastify({ bodyLimit, logger: ${logger}${design.exposeHeadRoutes === false ? ", exposeHeadRoutes: false" : ""} }).withTypeProvider<JsonSchemaToTsProvider>();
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
  // monoatlas:managed-http-options:v1
${options.setup.join("\n")}
${options.registrations.join("\n")}
  // monoatlas:managed-http-options:v1:end
  app.register(registerApplication);
  return app;
}
${standardExport ? "" : `\nexport { buildApp as ${entry.export} };\n`}
`;
}

function openApiExportSource(architecture: ServerArchitectureConfig) {
  const scriptPath = "src/scripts/export-openapi.ts";
  const artifact = architecture.fastify!.options.openapiExport!.artifact;
  return String.raw`import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

${appFactoryImport(architecture, scriptPath)}

const app = buildApp({ environment: Object.fromEntries(${JSON.stringify(Object.entries(projectFastifyTestEnvironment(architecture.fastify!.options)))}) });
const outputPath = resolve(process.cwd(), ${JSON.stringify(artifact)});

try {
  await app.ready();
  const document = app.swagger();
  if (!document || typeof document !== "object" || !document.paths) {
    throw new Error("Fastify did not produce an OpenAPI paths document.");
  }
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(document, null, 2) + "\n", { encoding: "utf8" });
  process.stdout.write("Wrote " + outputPath + "\n");
} finally {
  await app.close();
}
`;
}

function exampleModuleFiles(workspaceRoot: string, unit: string, { ports, adapters, layerRoot }: { ports: string; adapters: string; layerRoot: string }) {
  const root = `${workspaceRoot}/src/modules/${unit}`;
  return [
    generatedEntry(`${root}/domain/example-record.ts`, String.raw`export interface ExampleRecord {
  id: string;
  label: string;
}

`, "example"),
    generatedEntry(`${root}/application/${ports}example-repository-port.ts`, String.raw`import type { ExampleRecord } from "${layerRoot}/domain/example-record.ts";

export interface ExampleRepository {
  save(record: ExampleRecord): Promise<ExampleRecord>;
}
`, "example"),
    generatedEntry(`${root}/application/create-example.ts`, String.raw`import type { ExampleRecord } from "../domain/example-record.ts";
import type { ExampleRepository } from "./${ports}example-repository-port.ts";

export function createExampleUseCase(repository: ExampleRepository) {
  return (record: ExampleRecord): Promise<ExampleRecord> => repository.save(record);
}

export type CreateExample = ReturnType<typeof createExampleUseCase>;
`, "example"),
    generatedEntry(`${root}/infrastructure/${adapters}in-memory-example-repository-adapter.ts`, String.raw`import type { ExampleRecord } from "${layerRoot}/domain/example-record.ts";
import type { ExampleRepository } from "${layerRoot}/application/${ports}example-repository-port.ts";

export class InMemoryExampleRepository implements ExampleRepository {
  readonly #records = new Map<string, ExampleRecord>();

  async save(record: ExampleRecord): Promise<ExampleRecord> {
    const saved = { ...record };
    this.#records.set(saved.id, saved);
    return { ...saved };
  }
}
`, "example"),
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
`, "example"),
    generatedEntry(`${root}/composition/fastify-plugin.ts`, `import type { FastifyInstance } from "fastify";

import { createExampleUseCase } from "../application/create-example.ts";
import { InMemoryExampleRepository } from "../infrastructure/${adapters}in-memory-example-repository-adapter.ts";
import { createExampleRoutePlugin } from "../presentation/http/example-route.ts";

export default async function registerExampleModule(app: FastifyInstance): Promise<void> {
  const repository = new InMemoryExampleRepository();
  const createExample = createExampleUseCase(repository);
  await app.register(createExampleRoutePlugin(createExample));
}
`),
  ];
}

function testSource(design: ServerDesign, architecture: ServerArchitectureConfig) {
  const hasTopLevelBackground = [architecture.schedule, architecture.workers]
    .some((runtime) => runtime?.bootstrap.file === "src/app/bootstrap/main.ts" && runtime.bootstrap.export === null);
  if (!architecture.fastify) return String.raw`/*
 * @scenario-id server-runtime-${design.applicationId}
 * @targets application:${design.applicationId}
 * @scenario Serwer uruchamia zadeklarowane procesy i zwalnia ich zasoby.
 * @flow Bootstrap aplikacji → zadeklarowane mechanizmy → poprawne zamknięcie.
 * @expect Proces zamyka swoje zasoby i usuwa tylko własne nasłuchiwacze.
 */
import assert from "node:assert/strict";
import { ${hasTopLevelBackground ? "after, " : ""}test } from "node:test";
import { startServer${hasTopLevelBackground ? ", closeTopLevelBackground" : ""} } from "../../src/app/bootstrap/main.ts";
${hasTopLevelBackground ? "after(async () => closeTopLevelBackground());" : ""}

test("server runtime removes the signal listeners it owns", async () => {
  const beforeInt = process.listenerCount("SIGINT");
  const beforeTerm = process.listenerCount("SIGTERM");
  const runtime = await startServer();
  try {
    assert.equal(process.listenerCount("SIGINT"), beforeInt + 1);
    assert.equal(process.listenerCount("SIGTERM"), beforeTerm + 1);
  } finally {
    await runtime.close();
  }
  assert.equal(process.listenerCount("SIGINT"), beforeInt);
  assert.equal(process.listenerCount("SIGTERM"), beforeTerm);
});
`;
  const { testFixtures } = projectFastifyOptions(architecture.fastify.options);
  const exampleAssertions = design.example ? String.raw`
test("declared example validates input and returns the module use case result", async (context) => {
  const app = buildApp({ environment });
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
  const healthAssertions = architecture.fastify?.routes?.some(({ method, url }) => method === "GET" && url === "/health")
    ? `test("health endpoint returns a typed JSON response", async () => {
  const response = await app.inject({ method: "GET", url: "/health" });
  assert.equal(response.statusCode, 200);
  assert.equal(String(response.headers["content-type"] ?? "").split(";")[0], "application/json");
  assert.deepEqual(response.json(), { status: "ok" });
});\n\n`
    : "";
  const content = String.raw`/*
 * @scenario-id server-runtime-${design.applicationId}
 * @targets application:${design.applicationId}
 * @scenario Serwer udostępnia stabilny kontrakt HTTP i poprawnie zamyka zasoby.
 * @flow Publiczny serwer Fastify → trasy aplikacji → odpowiedź HTTP oraz shutdown.
 * @expect Żądania otrzymują jawne odpowiedzi, a zamknięcie usuwa własne zasoby procesu.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import type { FastifyInstance, InjectOptions } from "fastify";
import type { JsonSchemaToTsProvider } from "@fastify/type-provider-json-schema-to-ts";

${appFactoryImport(architecture, "tests/integration/server-runtime.integration.test.ts")}
import { readRuntimeConfig, startServer${hasTopLevelBackground ? ", closeTopLevelBackground" : ""} } from "../../src/app/bootstrap/main.ts";

// monoatlas:managed-http-test-environment:v1
const environment = Object.fromEntries(${JSON.stringify(Object.entries(testFixtures.environment))});
const app = buildApp({ environment });
const bodySchema = ${body};
${httpNewClientTestHelper.join("\n")}

before(async () => {
  const typedApp = app.withTypeProvider<JsonSchemaToTsProvider>();
  typedApp.post("${url}", { schema: { body: bodySchema } }, async (request) => request.body);
  await app.ready();
});

after(async () => {
  await app.close();
  ${hasTopLevelBackground ? "await closeTopLevelBackground();" : ""}
});

${healthAssertions}test("unknown routes use the stable JSON error contract", async () => {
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
  const smallApp = buildApp({ bodyLimit: 16, environment });
  const largerApp = buildApp({ bodyLimit: 128, environment });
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
  const server = await startServer({ host: "127.0.0.1", port: 0 }, environment);
  try {
    assert.equal(process.listenerCount("SIGINT"), beforeInt + 1);
    assert.equal(process.listenerCount("SIGTERM"), beforeTerm + 1);
  } finally {
    await server.close();
  }
  assert.equal(process.listenerCount("SIGINT"), beforeInt);
  assert.equal(process.listenerCount("SIGTERM"), beforeTerm);
});
${exampleAssertions}
// monoatlas:managed-rate-limit-test:v1
${testFixtures.rateLimit}
// monoatlas:managed-rate-limit-test:v1:end
`;
  return isolateHttpTestRequests(content);
}

function backgroundTestSource(architecture: ServerArchitectureConfig, applicationId: string) {
  if (!architecture.schedule && !architecture.workers) return null;
  const testFile = "tests/integration/server-background-runtime.integration.test.ts";
  const imports = [
    'import assert from "node:assert/strict";',
    'import { test } from "node:test";',
  ];
  const scheduleJobsImport = architecture.schedule ? relativeSeedPath(testFile, architecture.schedule.entry.file) : null;
  const workerEntryImport = architecture.workers ? relativeSeedPath(testFile, architecture.workers.entry.file) : null;
  const schedulerImport = relativeSeedPath(testFile, "src/app/infrastructure/in-memory-scheduler.ts");
  const workerRuntimeImport = relativeSeedPath(testFile, "src/app/infrastructure/in-memory-worker-runtime.ts");
  const producerUnit = workerExampleProducerUnit(architecture);
  if (architecture.schedule) imports.push(`import { ${architecture.schedule.entry.export} as scheduleJobs } from "${scheduleJobsImport}";`, `import { InMemoryScheduler } from "${schedulerImport}";`);
  if (architecture.workers) imports.push(`import { ${architecture.workers.entry.export} as startWorkers } from "${workerEntryImport}";`, `import { InMemoryWorkerRuntime } from "${workerRuntimeImport}";`);
  const idempotentHandler = architecture.workers?.consumers.find(({ handler }) => handler.export === "handleExampleMessage");
  if (producerUnit) imports.push(`import { publishExampleMessage } from "${relativeSeedPath(testFile, `${architecture.directories.units}/${producerUnit}/${architecture.entries.public}`)}";`);
  const tests = [];
  if (architecture.schedule) tests.push(`test("schedule entry connects the declared handlers and the timer stops after close", async () => {
  const registrations: Array<{ id: string; handler: () => Promise<void> }> = [];
  await scheduleJobs({ schedule: (job) => { registrations.push(job); }, close: async () => {} });
  assert.deepEqual(registrations.map(({ id }) => id), ${JSON.stringify(architecture.schedule.jobs.map(({ id }) => id))});
  await Promise.all(registrations.map(({ handler }) => handler()));

  const scheduler = new InMemoryScheduler();
  let runs = 0;
  scheduler.schedule({ id: "shutdown-probe", schedule: { everyMs: 2 }, handler: async () => { runs += 1; } });
  await new Promise((resolve) => setTimeout(resolve, 15));
  await scheduler.close();
  const runsAtClose = runs;
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(runsAtClose > 0);
  assert.equal(runs, runsAtClose);
});`);
  if (architecture.workers) tests.push(`test("worker entry registers declared queues, retries failures and drains on shutdown", async () => {
  const registrations: Array<{ id: string; queue: string }> = [];
  await startWorkers({ register: ({ id, queue, handler }) => { registrations.push({ id, queue }); assert.equal(typeof handler, "function"); } });
  assert.deepEqual(registrations, ${JSON.stringify(architecture.workers.consumers.map(({ id, queue }) => ({ id, queue })))});

  const runtime = new InMemoryWorkerRuntime();
  let attempts = 0;
  runtime.register({ id: "retry-probe", queue: "retry-probe", handler: async () => {
    attempts += 1;
    if (attempts < 3) throw new Error("retry");
  } });
  await runtime.enqueue("retry-probe", { id: "message-1", text: "test" });
  assert.equal(attempts, 3);
  await runtime.close();
  await assert.rejects(runtime.enqueue("retry-probe", { id: "message-2", text: "test" }), /closed/);
});`);
  if (idempotentHandler) tests.push(`test("the example worker safely acknowledges a duplicate message", async () => {
  const runtime = new InMemoryWorkerRuntime();
  await startWorkers(runtime);
  const message = { id: "duplicate-probe", text: "confirmation" };
  let outcome: unknown[] = [];
  const publish = () => publishExampleMessage({ enqueue: async (queuedMessage) => {
    outcome = await runtime.enqueue(${JSON.stringify(idempotentHandler.queue)}, queuedMessage);
  } }, message);
  await publish();
  assert.deepEqual(outcome, ["handled"]);
  await publish();
  assert.deepEqual(outcome, ["duplicate"]);
  await runtime.close();
});`);
  return `/*
 * @scenario-id server-background-runtime-${applicationId}
 * @targets application:${applicationId}
 * @scenario Harmonogram i worker uruchamiają zadeklarowane funkcje i zamykają zasoby.
 * @flow Bootstrap → wpisy harmonogramu i workerów → obsługa wiadomości oraz shutdown.
 * @expect Zadeklarowane funkcje są połączone, ponowienie działa, a zamknięcie zatrzymuje zasoby.
 */
${imports.join("\n")}

${tests.join("\n\n")}
`;
}

function readme(design: ServerDesign, packageName: string, architecture: ServerArchitectureConfig) {
  const registration = !architecture.fastify ? "HTTP routes are not enabled for this application." : architecture.fastify.registration === "autoload"
    ? "The app loads the health plugin and declared module assembly plugins with `@fastify/autoload`."
    : "The app registers the health plugin and declared module assembly plugins explicitly.";
  const guidePath = "../".repeat(design.root.split("/").length) + ".monoatlas/AGENTS.md";
  return `# ${design.applicationId} Node server\n\n` +
    `This is a Node.js ${design.applicationId} server using TypeScript ESM${architecture.fastify ? " and Fastify 5" : ""}. The runtime reference is Node v${runtimeCatalog.node.reference}; supported versions: ${runtimeCatalog.node.engines}.\n\n` +
    `- Build: \`npm run build --workspace ${packageName}\`\n` +
    `- Development: \`npm run dev --workspace ${packageName}\`\n` +
    `- Start: \`npm run start --workspace ${packageName}\`\n` +
    `- Tests: \`npm test --workspace ${packageName}\`\n\n` +
    `${architecture.fastify?.options?.openapiExport ? `- OpenAPI export: \`npm run openapi:export\` (writes \`${architecture.fastify.options.openapiExport.artifact}\`)\n\n` : ""}` +
    `- Dependency analysis: \`npm run knip\` from the repository root\n\n` +
    `\`matlas check\` runs the enabled repository checks. Other commands are listed in the [CLI reference](${guidePath}).\n\n` +
    `${registration}\n\n` +
    `${architecture.fastify ? "The technical health route is `GET /health`. " : ""}Set \`HOST\` and \`PORT\` in the environment; defaults are \`127.0.0.1\` and \`3000\`. Copy \`.env.example\` to \`.env\` for local development.\n`;
}

/** Render Node-only source and workspace metadata for the server seed design. */
export function createServerRuntime(design: ServerDesign, architecture: ServerArchitectureConfig): { entries: ReturnType<typeof generatedEntry>[] } {
  const root = design.root;
  const packageName = `@monoatlas/${design.applicationId}`;
  const scheduledHandlers = architecture.schedule?.jobs ?? [];
  const workerHandlers = architecture.workers?.consumers ?? [];
  const producerUnit = workerExampleProducerUnit(architecture);
  const runtimeExports = Object.fromEntries(design.units.map((unit) => [unit, {
    scheduled: scheduledHandlers.filter(({ handler }) => handler.module === unit).map(({ handler }) => handler.export),
    worker: workerHandlers.filter(({ handler }) => handler.module === unit).map(({ handler }) => handler.export),
  }]));
  const manifest = serverManifest(design, packageName, architecture);
  const defaultRegistrations = `${architecture.directories.assembly}/index.ts`;
  const httpRegistrationPaths = [architecture.fastify?.entry.file, architecture.workers?.adapter.kind === "custom" ? architecture.workers.adapter.file : undefined];
  const registrations = httpRegistrationPaths.includes(defaultRegistrations)
    ? `${architecture.directories.assembly}/register-application-http.ts` : defaultRegistrations;
  const entries = [
    generatedEntry(".gitignore", `${CODEGRAPH_GITIGNORE_LINES.join("\n")}\n`),
    generatedEntry("package.json", json(rootManifest(design, packageName, architecture))),
    generatedEntry(".monoatlas/config.yaml", authoredRepositoryConfigJson(serverConfig(design, architecture, manifest.dependencies))),
    generatedEntry(".monoatlas/AGENTS.md", REPOSITORY_AGENT_GUIDE),
    generatedEntry(".monoatlas/knip.json", json(knipConfig(design, architecture))),
    generatedEntry(`${root}/package.json`, json(manifest)),
    generatedEntry(`${root}/tsconfig.json`, json(tsconfig())),
    generatedEntry(`${root}/tsconfig.build.json`, json(buildTsconfig())),
    generatedEntry(`${root}/.env.example`, ["HOST=127.0.0.1", "PORT=3000",
      ...(architecture.fastify?.options.cors && "env" in architecture.fastify.options.cors.origin && architecture.fastify.options.cors.origin.env ? [`${architecture.fastify.options.cors.origin.env}=https://client.example.test`] : []),
      ...(architecture.fastify?.options.jwt ? [`${architecture.fastify.options.jwt.secretEnv}=replace-with-at-least-32-bytes`] : [])].join("\n") + "\n", "structural"),
    generatedEntry(`${root}/.node-version`, `${runtimeCatalog.node.reference}\n`),
    generatedEntry(`${root}/README.md`, readme(design, packageName, architecture), "structural"),
    generatedEntry(`${root}/src/app/bootstrap/main.ts`, bootstrapSource(architecture)),
    ...backgroundProcessFiles(architecture).filter((file) => file !== "src/app/bootstrap/main.ts")
      .map((file) => generatedEntry(`${root}/${file}`, renderBackgroundProcess(architecture, file))),
    ...(architecture.fastify ? [
      generatedEntry(`${root}/${architecture.fastify.entry.file}`, buildAppSource(design, architecture.fastify, registrations, architecture.logging)),
      generatedEntry(`${root}/${registrations}`, appAssemblySource(architecture)),
      ...(architecture.fastify.options.openapiExport ? [generatedEntry(`${root}/src/scripts/export-openapi.ts`, openApiExportSource(architecture))] : []),
      ...(architecture.fastify.routes.some(({ method, url }) => method === "GET" && url === "/health")
        ? [generatedEntry(`${root}/src/app/plugins/health.ts`, healthSource())] : []),
    ] : []),
    ...sharedRuntimeContractFile(root, architecture),
    ...(architecture.schedule ? scheduleRuntimeFiles(root, architecture.schedule, architecture) : []),
    ...(architecture.workers ? workerRuntimeFiles(root, architecture.workers, architecture) : []),
    ...customWorkerAdapterFile(root, architecture.workers),
    ...workerExampleProducerEntries(root, architecture, producerUnit),
    generatedEntry(`${root}/tests/integration/server-runtime.integration.test.ts`, testSource(design, architecture)),
    ...(architecture.schedule || architecture.workers ? [generatedEntry(`${root}/tests/integration/server-background-runtime.integration.test.ts`, backgroundTestSource(architecture, design.applicationId)!)] : []),
  ];

  design.units.forEach((unit, index) => {
    entries.push(...serverModuleFiles(root, unit, index, {
      example: design.example,
      runtimeProducer: unit === producerUnit,
      runtimeExports: runtimeExports[unit],
      httpRegistration: Boolean(architecture.fastify?.modules?.[unit]),
      moduleRoot: architecture.directories.units, applicationLayer: architecture.layers.application,
      compositionLayer: architecture.layers.composition, publicEntry: architecture.entries.public,
    }));
  });
  entries.push(...createBackgroundHandlerEntries(root, architecture));
  if (design.example) entries.push(...exampleModuleFiles(root, design.units[0], serverModuleLayout(architecture.modules[design.units[0]])));
  return { entries };
}
