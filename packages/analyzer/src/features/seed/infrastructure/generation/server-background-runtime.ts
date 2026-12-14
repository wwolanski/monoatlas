import type { ArchitectureContentKind, ServerArchitectureConfig, ServerScheduleConfig, ServerWorkersConfig } from "#src/features/architecture/index.js";
import { relativeSeedPath } from "#src/features/seed/infrastructure/generation/relative-seed-path.js";
import { generatedEntry } from "#src/features/seed/infrastructure/generation/server-module-files.js";

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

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

export function scheduleRuntimeFiles(workspaceRoot: string, configuration: ServerScheduleConfig, architecture: ServerArchitectureConfig): ReturnType<typeof generatedEntry>[] {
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

export function workerRuntimeFiles(workspaceRoot: string, configuration: ServerWorkersConfig, architecture: ServerArchitectureConfig): ReturnType<typeof generatedEntry>[] {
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
