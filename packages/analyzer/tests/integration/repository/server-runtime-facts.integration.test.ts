/*
 * @scenario-id monoatlas-analyzer-server-runtime-facts
 * @targets package:analyzer
 * @scenario extracts statically recognizable startup and registration facts
 * @flow Write a server fixture → collect runtime facts → compare paths, bindings and unknown evidence.
 * @expect Recognized registrations preserve their source and declaration identity.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ServerArchitectureConfig } from "#src/features/architecture/index.js";
import { collectServerRuntimeFacts } from "#src/features/repository/infrastructure/observation/server-runtime-facts.js";

const roots: string[] = [];

function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-server-runtime-facts-"));
  roots.push(root);
  return root;
}

function write(root: string, relative: string, contents: string) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return relative;
}

function collect(root: string, files: string[], architecture: Record<string, unknown>) {
  return collectServerRuntimeFacts({ root, files, application: { root: "apps/api", architecture: {
    directories: { shared: "src/shared" }, ...architecture,
  } as ServerArchitectureConfig } });
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("collectServerRuntimeFacts", () => {
  it("follows explicit bootstrap calls and resolves named handlers through module public entries", () => {
    const root = repository();
    const bootstrap = write(root, "apps/api/src/app/bootstrap/index.ts", `
      import { scheduleJobs } from "../assembly/schedule-jobs.js";
      import { startWorkers } from "../assembly/start-workers.js";
      import { createScheduler } from "../../composition/scheduler.js";
      import { createWorkers } from "../../composition/workers.js";
      async function configure() {
        scheduleJobs(createScheduler());
        const workers = await createWorkers();
        startWorkers(workers);
      }
      export function start() {
        configure();
        configure();
      }
    `);
    const scheduleJobs = write(root, "apps/api/src/app/assembly/schedule-jobs.ts", `
      import { purgeExpiredSessions } from "../../modules/sessions/index.js";
      export function scheduleJobs(scheduler: Scheduler) {
        const recurring = scheduler;
        recurring.schedule({ id: "purge-sessions", schedule: { everyMs: 60000 }, handler: purgeExpiredSessions });
      }
    `);
    const startWorkers = write(root, "apps/api/src/app/assembly/start-workers.ts", `
      import { sendOrderConfirmation as sendConfirmation } from "../../modules/orders/index.js";
      export function startWorkers(workers: WorkerRegistry) {
        workers.register({ id: "confirmation-worker", queue: "order-confirmations", handler: sendConfirmation });
      }
    `);
    const schedulerAdapter = write(root, "apps/api/src/composition/scheduler.ts", "export function createScheduler() { return {} }");
    const workerAdapter = write(root, "apps/api/src/composition/workers.ts", "export async function createWorkers() { return {} }");
    const sessions = write(root, "apps/api/src/modules/sessions/index.ts", "export async function purgeExpiredSessions() {}");
    const orders = write(root, "apps/api/src/modules/orders/index.ts", 'export * from "./application/send-confirmation.js"');
    const confirmation = write(root, "apps/api/src/modules/orders/application/send-confirmation.ts", "export async function sendOrderConfirmation() {}");
    const architecture = {
      schedule: { bootstrap: { file: "src/app/bootstrap/index.ts", export: "start" },
        entry: { file: "src/app/assembly/schedule-jobs.ts", export: "scheduleJobs" } },
      workers: { bootstrap: { file: "src/app/bootstrap/index.ts", export: "start" },
        entry: { file: "src/app/assembly/start-workers.ts", export: "startWorkers" } },
    };

    const facts = collect(root, [bootstrap, scheduleJobs, startWorkers, schedulerAdapter, workerAdapter, sessions, orders, confirmation], architecture);

    expect(facts.schedule.startup).toBe("verified");
    expect(facts.schedule.entry).toBe("verified");
    expect(facts.schedule.startupCalls).toBe(2);
    expect(facts.schedule.registrations).toEqual([expect.objectContaining({ id: "purge-sessions", schedule: { everyMs: 60000 },
      handler: { path: sessions, export: "purgeExpiredSessions" } })]);
    expect(facts.workers.startup).toBe("verified");
    expect(facts.workers.startupCalls).toBe(2);
    expect(facts.workers.registrations).toEqual([expect.objectContaining({ id: "confirmation-worker", queue: "order-confirmations",
      handler: { path: orders, export: "sendOrderConfirmation" } })]);
    expect(facts.workers.adapterBindings).toHaveLength(2);
    expect(facts.workers.adapterBindings?.[0]).toEqual(expect.objectContaining({ adapter: { path: workerAdapter, export: "createWorkers" } }));
    expect(facts.errors).toEqual([]);
  });

  it("ignores imported but uncalled entries and reports conditional startup as unknown", () => {
    const root = repository();
    const bootstrap = write(root, "apps/api/src/app/bootstrap/index.ts", `
      import { scheduleJobs } from "../assembly/schedule-jobs.js";
      export function start(enabled: boolean) { if (enabled) scheduleJobs({}); }
    `);
    const scheduleJobs = write(root, "apps/api/src/app/assembly/schedule-jobs.ts", `
      import { purge } from "../../modules/sessions/index.js";
      export function scheduleJobs(scheduler: Scheduler) {
        const timeZone = process.env.TIME_ZONE;
        scheduler.schedule({ id: "purge", schedule: { time: "02:30", timeZone }, handler: purge });
      }
    `);
    const sessions = write(root, "apps/api/src/modules/sessions/index.ts", "export function purge() {}");
    const config = { schedule: { bootstrap: { file: "src/app/bootstrap/index.ts", export: "start" },
      entry: { file: "src/app/assembly/schedule-jobs.ts", export: "scheduleJobs" } } };

    const facts = collect(root, [bootstrap, scheduleJobs, sessions], config);

    expect(facts.schedule.startup).toBe("unknown");
    expect(facts.schedule.startupCalls).toBe(1);
    expect(facts.schedule.registrations[0].reachable).toBe("unknown");
    expect(facts.schedule.registrations[0].schedule).toEqual({ time: "02:30", timeZone: null });
    expect(facts.schedule.incomplete).toContainEqual(expect.objectContaining({ fields: ["timeZone"] }));
  });

  it("reports a missing bootstrap call even when the entry itself contains a valid registration", () => {
    const root = repository();
    const bootstrap = write(root, "apps/api/src/app/bootstrap/index.ts", "export function start() { return true }");
    const scheduleJobs = write(root, "apps/api/src/app/assembly/schedule-jobs.ts", `
      import { purge } from "../../modules/sessions/index.js";
      export function scheduleJobs(scheduler: Scheduler) {
        scheduler.schedule({ id: "purge", schedule: { everyMs: 60000 }, handler: purge });
      }
    `);
    const sessions = write(root, "apps/api/src/modules/sessions/index.ts", "export function purge() {}");
    const config = { schedule: { bootstrap: { file: "src/app/bootstrap/index.ts", export: "start" },
      entry: { file: "src/app/assembly/schedule-jobs.ts", export: "scheduleJobs" } } };

    const facts = collect(root, [bootstrap, scheduleJobs, sessions], config);

    expect(facts.schedule.startup).toBe("missing");
    expect(facts.schedule.registrations).toEqual([expect.objectContaining({ id: "purge", reachable: false })]);
  });

  it("recognizes recurring custom clocks that invoke work and excludes one-shot timeouts", () => {
    const root = repository();
    const bootstrap = write(root, "apps/api/src/app/bootstrap/index.ts", "export function start() {}\n");
    const route = write(root, "apps/api/src/modules/vault/presentation/vault-routes.ts", `
      export function registerVaultRoutes(app: App) {
        app.register();
        const cleanup = setInterval(() => { collectExpiredVaultItems(); }, 60000);
        app.addHook("onClose", () => clearInterval(cleanup));
        const compaction = clock.every(() => { compactVaultIndex(); }, 30000);
        return () => clock.cancel(compaction);
        setInterval(() => { sendHeartbeat(); }, 10000);
        setInterval(() => { retryFailedRequest(); }, 3000);
        items.every((item) => item.isValid());
        setTimeout(() => { sendResponse(); }, 1000);
      }
    `);
    const entry = write(root, "apps/api/src/app/assembly/schedule-jobs.ts", `
      export function scheduleJobs(scheduler: Scheduler) {
        const timer = setInterval(() => { runDeclaredScheduleWork(); }, 5000);
        return () => clearInterval(timer);
      }
    `);
    const facts = collect(root, [bootstrap, route, entry], { schedule: {
      bootstrap: { file: "src/app/bootstrap/index.ts", export: "start" },
      entry: { file: "src/app/assembly/schedule-jobs.ts", export: "scheduleJobs" },
    } });

    expect(facts.schedule.registrations).toHaveLength(3);
    expect(facts.schedule.registrations).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: route, customRecurringClock: true, id: null, reachable: "unknown", inConfiguredEntry: false }),
      expect.objectContaining({ path: entry, customRecurringClock: true, inConfiguredEntry: true }),
    ]));
  });

  it("finds registrations placed in another explicitly typed runtime-port function", () => {
    const root = repository();
    const bootstrap = write(root, "apps/api/src/app/bootstrap/index.ts", "export function start() {}");
    const startWorkers = write(root, "apps/api/src/app/assembly/start-workers.ts", "export function startWorkers(workers: WorkerRegistry) {}");
    const runtimeTypes = write(root, "apps/api/src/shared/server-runtime.types.ts", "export interface WorkerRegistry { register(input: unknown): void }");
    const misplaced = write(root, "apps/api/src/modules/orders/application/register-confirmation.ts", `
      import type { WorkerRegistry as QueueRegistry } from "../../../shared/server-runtime.types.js";
      import { sendOrderConfirmation } from "../index.js";
      export function registerConfirmation(workers: QueueRegistry) {
        workers.register({ id: "confirmation", queue: "order-confirmations", handler: sendOrderConfirmation });
      }
    `);
    const orders = write(root, "apps/api/src/modules/orders/index.ts", "export async function sendOrderConfirmation() {}");
    const architecture = { workers: { bootstrap: { file: "src/app/bootstrap/index.ts", export: "start" },
      entry: { file: "src/app/assembly/start-workers.ts", export: "startWorkers" } } };

    const facts = collect(root, [bootstrap, startWorkers, runtimeTypes, misplaced, orders], architecture);

    expect(facts.workers.registrations).toEqual([expect.objectContaining({ path: misplaced, id: "confirmation",
      handler: { path: orders, export: "sendOrderConfirmation" }, reachable: false, inConfiguredEntry: false })]);
    expect(facts.workers.startup).toBe("missing");
  });

  it("keeps contract symbol errors and handler factory calls separate from unresolved handlers", () => {
    const root = repository();
    const bootstrap = write(root, "apps/api/src/app/bootstrap/index.ts", "export function start() {}");
    const scheduleJobs = write(root, "apps/api/src/app/assembly/schedule-jobs.ts", `
      import { missingHandler, purge } from "../../modules/sessions/index.js";
      import purgeDefault from "../../modules/sessions/index.js";
      const handlers: Record<string, () => void> = {};
      export function scheduleJobs(scheduler: Scheduler) {
        scheduler.schedule({ id: "missing-export", schedule: { everyMs: 1000 }, handler: missingHandler });
        scheduler.schedule({ id: "default-export", schedule: { everyMs: 1000 }, handler: purgeDefault });
        scheduler.schedule({ id: "factory-call", schedule: { everyMs: 1000 }, handler: purge() });
        scheduler.schedule({ id: "dynamic", schedule: { everyMs: 1000 }, handler: handlers[process.env.HANDLER!] });
      }
    `);
    const sessions = write(root, "apps/api/src/modules/sessions/index.ts", "export function purge() {}");
    const architecture = { schedule: { bootstrap: { file: "src/app/bootstrap/index.ts", export: "start" },
      entry: { file: "src/app/assembly/schedule-jobs.ts", export: "scheduleJobs" } } };

    const facts = collect(root, [bootstrap, scheduleJobs, sessions], architecture);

    expect(facts.schedule.registrations.map(({ id, handlerResolution, handler }) => ({ id, handlerResolution, handler }))).toEqual([
      { id: "missing-export", handlerResolution: "missing", handler: null },
      { id: "default-export", handlerResolution: "missing", handler: null },
      { id: "factory-call", handlerResolution: "not-callable", handler: null },
      { id: "dynamic", handlerResolution: "unknown", handler: null },
    ]);
  });

  it("collects recognized registrations for an unselected mechanism without applying activation", () => {
    const root = repository();
    const runtimeTypes = write(root, "apps/api/src/shared/server-runtime.types.ts", "export interface Scheduler { schedule(input: unknown): void }");
    const registrations = write(root, "apps/api/src/modules/sessions/application/register-jobs.ts", `
      import type { Scheduler } from "../../../shared/server-runtime.types.js";
      import { purge } from "../index.js";
      export function registerJobs(scheduler: Scheduler) {
        scheduler.schedule({ id: "purge", schedule: { everyMs: 1000 }, handler: purge });
      }
    `);
    const sessions = write(root, "apps/api/src/modules/sessions/index.ts", "export function purge() {}");

    const facts = collect(root, [runtimeTypes, registrations, sessions], {});

    expect(facts.schedule.registrations).toEqual([expect.objectContaining({ id: "purge", reachable: false,
      inConfiguredEntry: false, handler: { path: sessions, export: "purge" } })]);
  });

  it("walks top-level bootstrap calls and leaves a missing runtime argument unresolved", () => {
    const root = repository();
    const bootstrap = write(root, "apps/api/src/app/bootstrap/main.ts", `
      import { scheduleJobs } from "../assembly/schedule-jobs.js";
      function configure() { scheduleJobs(); }
      configure();
    `);
    const scheduleJobs = write(root, "apps/api/src/app/assembly/schedule-jobs.ts", `
      import { purge } from "../../modules/sessions/index.js";
      export function scheduleJobs(scheduler: Scheduler) {
        scheduler.schedule({ id: "purge", schedule: { everyMs: 1000 }, handler: purge });
      }
    `);
    const sessions = write(root, "apps/api/src/modules/sessions/index.ts", "export function purge() {}");
    const architecture = { schedule: { bootstrap: { file: "src/app/bootstrap/main.ts", export: null },
      entry: { file: "src/app/assembly/schedule-jobs.ts", export: "scheduleJobs" } } };

    const facts = collect(root, [bootstrap, scheduleJobs, sessions], architecture);

    expect(facts.schedule.startup).toBe("unknown");
    expect(facts.schedule.startupCalls).toBe(1);
    expect(facts.schedule.registrations).toEqual([expect.objectContaining({ id: "purge", inConfiguredEntry: true, reachable: "unknown" })]);
  });
});
