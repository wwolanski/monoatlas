import { getDisabledHttpRuntimeOptions } from "#src/features/architecture/domain/http-runtime-options.js";
import type { FastifyArchitectureConfig, FastifyRuntimeOptions, ServerArchitectureConfig, ServerScheduleConfig, ServerWorkersConfig } from "#src/features/architecture/domain/repository-model.types.js";

const text = { type: "string", minLength: 1 };
const identifier = { type: "string", pattern: "^[a-zA-Z0-9][a-zA-Z0-9._-]*$" };
const symbol = { type: "string", pattern: "^[A-Za-z_$][\\w$]*$", not: { const: "default" } };
const packageName = { type: "string", pattern: "^(?:@[a-z0-9._-]+/)?[a-z0-9][a-z0-9._-]*$" };
const object = (properties: Record<string, object>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const array = (items: object) => ({ type: "array", items, uniqueItems: true });
const entry = object({ file: text, export: symbol });
const bootstrap = object({ file: text, export: { anyOf: [symbol, { type: "null" }] } });
const handler = object({ module: identifier, export: symbol });

const runtimeScheduleSchema = { anyOf: [
  object({ everyMs: { type: "integer", minimum: 1, maximum: 2147483647 } }),
  object({ time: { type: "string", pattern: "^(?:[01][0-9]|2[0-3]):[0-5][0-9]$" }, timeZone: text }),
] };

export const scheduleConfigSchema = object({
  version: { const: 1 }, bootstrap, entry,
  jobs: array(object({ id: identifier, handler, schedule: runtimeScheduleSchema })),
});

export const workersConfigSchema = object({
  version: { const: 1 }, bootstrap, entry,
  queues: array(identifier),
  consumers: array(object({ id: identifier, queue: identifier, handler })),
  adapter: { anyOf: [object({ kind: { const: "memory" } }), object({ kind: { const: "custom" }, ...entry.properties })] },
  libraries: array(packageName),
});

const serverRuntimeEntries = Object.freeze({
  schedule: Object.freeze({ file: "schedule-jobs.ts", export: "scheduleJobs" }),
  workers: Object.freeze({ file: "start-workers.ts", export: "startWorkers" }),
});

export function createServerHttp({ directories }: ServerArchitectureConfig,
  options: FastifyRuntimeOptions = getDisabledHttpRuntimeOptions()): FastifyArchitectureConfig {
  return { version: 1, registration: "explicit", entry: { file: `${directories.assembly}/build-app.ts`, export: "buildApp" },
    modules: {}, autoloadEntries: [], routes: [], options: structuredClone(options) };
}

function runtimeEntry({ directories }: ServerArchitectureConfig, kind: keyof typeof serverRuntimeEntries) {
  const entrypoint = serverRuntimeEntries[kind];
  return { version: 1 as const, bootstrap: { file: `${directories.bootstrap}/main.ts`, export: "startServer" },
    entry: { file: `${directories.assembly}/${entrypoint.file}`, export: entrypoint.export } };
}

export function createServerSchedule(architecture: ServerArchitectureConfig): ServerScheduleConfig {
  return { ...runtimeEntry(architecture, "schedule"), jobs: [] };
}

export function createServerWorkers(architecture: ServerArchitectureConfig): ServerWorkersConfig {
  return { ...runtimeEntry(architecture, "workers"), queues: [], consumers: [], adapter: { kind: "memory" }, libraries: [] };
}

function isSourceFile(value: unknown) {
  return typeof value === "string" && /\.[cm]?[jt]s$/.test(value) && !/[\\:*?{}\u005B\u005D]/.test(value) &&
    !/\.d\.[cm]?ts$/.test(value) &&
    value.split("/").every((part) => part && !part.startsWith(".") && !["node_modules", "dist", "coverage"].includes(part));
}

function validTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return !/^[+-]/.test(value);
  } catch {
    return false;
  }
}

/** Semantic checks run after schema validation and need no source observations. */
export function validateRuntimeConfig(architecture: ServerArchitectureConfig, units: readonly string[]): { field: string; code: string; message: string; }[] {
  const issues: { field: string; code: string; message: string }[] = [];
  const { directories } = architecture;
  for (const [kind, declarations] of [["schedule", "jobs"], ["workers", "consumers"]] as const) {
    const config = architecture[kind];
    if (!config) continue;
    const issue = (field: string, message: string) => issues.push({
      field: `architecture.${kind}.${field}`, code: "invalid-server-runtime-policy", message,
    });
    if (!isSourceFile(config.bootstrap.file) || !config.bootstrap.file.startsWith(`${directories.bootstrap}/`)) {
      issue("bootstrap.file", "Declare a concrete source file inside the application bootstrap directory.");
    }
    const expected = `${directories.assembly}/${serverRuntimeEntries[kind].file}`;
    if (config.entry.file !== expected) issue("entry.file", `Declare the assembly entry ${expected}.`);
    const identities = new Set<string>();
    for (const [index, registration] of ("jobs" in config ? config.jobs : config.consumers).entries()) {
      const field = `${declarations}.${index}`;
      if (identities.has(registration.id)) issue(`${field}.id`, `Declare ${registration.id} only once in this startup entry.`);
      identities.add(registration.id);
      if (!units.includes(registration.handler.module)) {
        issue(`${field}.handler.module`, "Choose a business module owned by this application.");
      }
      if ("schedule" in registration && "timeZone" in registration.schedule && !validTimeZone(registration.schedule.timeZone)) {
        issue(`${field}.schedule.timeZone`, "Use an IANA time zone such as Europe/Warsaw or UTC.");
      }
      if ("queue" in registration && "queues" in config && !config.queues.includes(registration.queue)) {
        issue(`${field}.queue`, `Declare the logical queue ${registration.queue} in workers.queues.`);
      }
    }
    if ("adapter" in config && config.adapter.kind === "custom") {
      const file = config.adapter.file;
      const adapterRoots = [directories.assembly, directories.plugins];
      if (!isSourceFile(file) || !adapterRoots.some((directory) => file.startsWith(`${directory}/`)) ||
        [config.entry.file, architecture.schedule?.entry.file, architecture.fastify?.entry.file].includes(file)) {
        issue("adapter.file", "Choose a separate application-owned adapter file in assembly or plugins.");
      }
    }
  }
  return issues;
}
