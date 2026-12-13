/*
 * @scenario-id monoatlas-analyzer-workspace-server-runtime-analysis
 * @targets package:analyzer
 * @scenario checks declared schedules and workers in their owning workspace
 * @flow Seed runtime declarations and source → run workspace analysis → inspect diagnostics and execution records.
 * @expect Each runtime violation and rule control is reported with the corresponding execution evidence.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runWorkspaceServerAnalysis } from "#src/features/analysis/composition/workspace-server-analysis.js";
import { createServerArchitecture, createServerSchedule, createServerWorkers, resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const scratch = new Set<string>();
const appRoot = "apps/api";
const main = "src/app/bootstrap/main.ts";
const scheduleEntry = "src/app/assembly/schedule-jobs.ts";
const workerEntry = "src/app/assembly/start-workers.ts";
const moduleEntry = "src/modules/orders/index.ts";
const scoped = (file: string) => `${appRoot}/${file}`;

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-runtime-analysis-"));
  scratch.add(root);
  const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
    servers: [{ id: "api", workspaceId: "api", root: appRoot, units: ["orders"] }] });
  const app = config.applications.api;
  const architecture = { ...createServerArchitecture({ units: ["orders"], portsAndAdapters: false }) };
  Object.assign(app, { architecture });
  Object.assign(app.rules, { "TYPE-001": false, "TYPE-003": false, "TYPE-004": false });
  architecture.schedule = { ...createServerSchedule(architecture),
    jobs: [{ id: "expire", handler: { module: "orders", export: "expire" }, schedule: { time: "07:00", timeZone: "UTC" } }] };
  architecture.workers = { ...createServerWorkers(architecture), queues: ["mail", "other"],
    consumers: [{ id: "confirmation", queue: "mail", handler: { module: "orders", export: "confirm" } }] };
  const files = new Map([
    [main, `import { scheduleJobs } from "../assembly/schedule-jobs.js";
import { startWorkers } from "../assembly/start-workers.js";
await scheduleJobs({}); await startWorkers({});`],
    [scheduleEntry, `import { expire } from "../../modules/orders/index.js";
export function scheduleJobs(scheduler: Scheduler) {
  scheduler.schedule({ id: "expire", schedule: { time: "07:00", timeZone: "UTC" }, handler: expire });
}`],
    [workerEntry, `import { confirm } from "../../modules/orders/index.js";
import type { WorkerRegistry } from "../../shared/server-runtime.types.js";
export function startWorkers(workers: WorkerRegistry) {
  workers.register({ id: "confirmation", queue: "mail", handler: confirm });
}`],
    [moduleEntry, "export function expire() {}\nexport function confirm() {}"],
    ["src/shared/server-runtime.types.ts", "export interface WorkerRegistry { register(registration: unknown): void }"],
  ]);
  Object.assign(architecture.schedule.bootstrap, { export: null });
  Object.assign(architecture.workers.bootstrap, { export: null });
  const run = () => {
    const inventory = { nodes: [], excluded: [], issues: [], files: Array.from(files, ([file, content]) => {
      const location = path.join(root, scoped(file));
      fs.mkdirSync(path.dirname(location), { recursive: true });
      fs.writeFileSync(location, content);
      return { path: scoped(file), workspaceId: "api",
        owner: file.startsWith("src/modules/") ? { kind: "business-unit" as const, applicationId: "api", workspaceId: "api", unitId: "orders" }
          : { kind: "application" as const, applicationId: "api", workspaceId: "api" } };
    }) };
    return runWorkspaceServerAnalysis({ root, command: "repo", config: { model: resolveRepositoryModel(config), tooling: config.tooling },
      inventory, graph: { nodes: [], errors: [], prerequisites: [], edges: [], unknown: [] } });
  };
  return { app, architecture, files, run };
}

const findings = (result: ReturnType<typeof runWorkspaceServerAnalysis>) => result.diagnostics.filter(({ ruleId }) => /^(?:SCHEDULE|WORKER)-/.test(ruleId));
const execution = (result: ReturnType<typeof runWorkspaceServerAnalysis>, id: string) => result.execution.find(({ ruleId }) => ruleId === id);

afterEach(() => {
  for (const root of scratch) fs.rmSync(root, { force: true, recursive: true });
  scratch.clear();
});

describe("server runtime workspace execution", () => {
  it("observes positive fixtures and reports a missing startup call without blaming the valid job declaration", () => {
    const { files, run } = fixture();
    const valid = run();
    expect(findings(valid)).toEqual([]);
    expect(execution(valid, "SCHEDULE-002")?.status).toBe("completed");
    expect(execution(valid, "WORKER-005")?.status).toBe("completed");
    files.set(main, files.get(main)!.replace("await scheduleJobs({}); ", ""));
    const missingCall = run();
    expect(findings(missingCall)).toMatchObject([{ ruleId: "SCHEDULE-002", location: { file: scoped(main) } }]);
  });

  it("keeps local enablement, severity and exceptions independent of other obligations", () => {
    const { app, files, run } = fixture();
    files.set(scheduleEntry, files.get(scheduleEntry)!.replace("07:00", "09:00").replace("UTC", "Europe/Warsaw"));
    files.set(workerEntry, files.get(workerEntry)!.replace('"mail"', '"other"'));
    app.rules["SCHEDULE-005"] = { enabled: true, severity: "warning", exceptions: [], options: {} };
    app.rules["SCHEDULE-010"] = { enabled: true, severity: null, exceptions: [scoped(scheduleEntry)], options: {} };
    app.rules["WORKER-005"] = false;
    const result = run();
    expect(findings(result)).toMatchObject([{ ruleId: "SCHEDULE-005", severity: "warning" }]);
    expect(execution(result, "SCHEDULE-010")?.status).toBe("excepted");
    expect(execution(result, "WORKER-005")?.status).toBe("disabled");
  });

  it("keeps dynamic timing evidence unknown without disguising a known timezone mismatch", () => {
    const { files, run } = fixture();
    files.set(scheduleEntry, files.get(scheduleEntry)!.replace('"07:00"', "process.env.JOB_TIME").replace('"UTC"', '"Europe/Warsaw"'));
    const result = run();
    expect(findings(result)).toMatchObject([{ ruleId: "SCHEDULE-010" }]);
    expect(execution(result, "SCHEDULE-005")?.status).toBe("unknown");
    expect(execution(result, "SCHEDULE-010")?.status).toBe("completed");
  });

  it("checks explicitly absent files and diagnoses recognized orphan registration", () => {
    const { architecture, files, run } = fixture();
    Reflect.deleteProperty(architecture, "workers");
    files.delete(scheduleEntry);
    const result = run();
    expect(findings(result).map(({ ruleId }) => ruleId).sort()).toEqual(["SCHEDULE-001", "WORKER-007"]);
    expect(execution(result, "SCHEDULE-001")?.status).toBe("completed");
  });
});
