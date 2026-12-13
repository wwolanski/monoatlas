import { describe, expect, it } from "vitest";

import { evaluateServerRuntime } from "#src/features/architecture/domain/server-runtime-contract.js";
import { serverConfig, serverHttp } from "#tests/support/mutable-server-config.js";
import {
  createServerSchedule, createServerWorkers, getRepositoryModelReference,
  inspectRepositoryModelPath, validateRepositoryModelConfig,
} from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

import type { ServerArchitectureOptions } from "@monoatlas/analyzer/architecture";


const root = "services/api";
const handlerPath = `${root}/src/modules/orders/index.ts`;

function fixture() {
  const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
    servers: [{ id: "api", workspaceId: "api", root, units: ["orders"] }] });
  const architecture = serverConfig({ units: ["orders"] });
  architecture.schedule = { ...createServerSchedule(architecture),
    jobs: [{ id: "expire", handler: { module: "orders", export: "expire" }, schedule: { time: "07:00", timeZone: "Europe/Warsaw" } }] };
  architecture.workers = { ...createServerWorkers(architecture), queues: ["orders", "mail"], libraries: ["redis"],
    consumers: [{ id: "confirm", queue: "mail", handler: { module: "orders", export: "confirm" } }] };
  config.applications.api.architecture = architecture;
  return { config, architecture };
}

interface Paths { schedule: string; workers: string; bootstrap: string }
interface Handler { path: string; export: string }
interface Registration {
  path: string; line?: number; column?: number; id: string | null;
  schedule?: { time?: string; timeZone?: string | null; everyMs?: number };
  handler?: Handler | null; customRecurringClock?: boolean; queue?: string;
}
interface Mechanism {
  startup: string; startupCalls: number; registrations: Registration[];
  incomplete?: (Registration & { fields: string[]; reason: string })[];
  adapterBindings?: { path: string; adapter: Handler }[];
}
interface Facts { files: string[]; schedule: Mechanism; workers: Mechanism }
interface Options { graph: { edges: { path: string; specifier: string }[] } }
type Change = (facts: Facts, paths: Paths) => void;

function evaluation({ config, architecture }: ReturnType<typeof fixture>, changes: { facts?: Change; options?: (options: Options) => void } = {}) {
  const app = getRepositoryModelReference(config).applications[0];
  const schedule = `${root}/${architecture.schedule?.entry.file ?? "src/app/assembly/schedule-jobs.ts"}`;
  const workers = `${root}/${architecture.workers?.entry.file ?? "src/app/assembly/start-workers.ts"}`;
  const bootstrap = `${root}/src/app/bootstrap/main.ts`;
  const facts: Facts = {
    files: [schedule, workers, bootstrap],
    schedule: { startup: "verified", startupCalls: 1, registrations: [{ path: schedule, line: 2, column: 1, id: "expire",
      schedule: { time: "07:00", timeZone: "Europe/Warsaw" }, handler: { path: handlerPath, export: "expire" } }] },
    workers: { startup: "verified", startupCalls: 1, registrations: [{ path: workers, line: 2, column: 1, id: "confirm",
      queue: "mail", handler: { path: handlerPath, export: "confirm" } }] },
  };
  const options: Options = { graph: { edges: [] } };
  changes.facts?.(facts, { schedule, workers, bootstrap });
  changes.options?.(options);
  return evaluateServerRuntime({ application: { ...app, architecture }, facts, ...options });
}

const codes = (findings: readonly { ruleId: string }[]) => findings.map(({ ruleId }) => ruleId).sort();

describe("Node server runtime declarations", () => {
  it("uses independently selected mechanisms and shows exact applied parameters in inspection", () => {
    const { config, architecture } = fixture();
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    const ruleIds = (input: typeof config) => codes(getRepositoryModelReference(input).applications[0].ruleApplications);
    const first = ruleIds(config);
    expect(first).toContain("SCHEDULE-010");
    expect(first).toContain("WORKER-005");
    expect(first).not.toContain("HTTP-001");
    expect(first).not.toContain("SCHEDULE-007");
    expect(first).not.toContain("WORKER-007");
    architecture.fastify = serverHttp(architecture);
    expect(ruleIds(config).filter((id) => id.startsWith("SCHEDULE-") || id.startsWith("WORKER-")))
      .toEqual(first.filter((id) => id.startsWith("SCHEDULE-") || id.startsWith("WORKER-")));
    const rootInspection = inspectRepositoryModelPath(config, root);
    expect((rootInspection.options as ServerArchitectureOptions).decisions.map(({ id, current }) => [id, current.value]))
      .toEqual([["http", true], ["schedule", true], ["workers", true]]);
    const worker = inspectRepositoryModelPath(config, `${root}/${architecture.workers!.entry.file}`);
    expect(worker.analysis.status).toBe("not-run");
    expect(worker.ruleApplications).toContainEqual(expect.objectContaining({ ruleId: "WORKER-005",
      parameters: { queues: [{ id: "confirm", queue: "mail" }] }, repositoryScope: { kind: "application", applicationId: "api" } }));
  });

  it("rejects unknown modules, queues, invalid time zones, wrong assembly paths and old declarations", () => {
    const { config, architecture } = fixture();
    architecture.schedule!.jobs.push({ id: "expire", handler: { module: "foreign", export: "expire" }, schedule: { time: "23:00", timeZone: "Warsaw" } });
    architecture.workers!.consumers[0].queue = "unknown";
    architecture.workers!.entry.file = "src/modules/orders/start-workers.ts";
    const fields = validateRepositoryModelConfig(config).map(({ field }) => field);
    expect(fields).toEqual(expect.arrayContaining([
      "applications.api.architecture.schedule.jobs.1.id",
      "applications.api.architecture.schedule.jobs.1.handler.module",
      "applications.api.architecture.schedule.jobs.1.schedule.timeZone",
      "applications.api.architecture.workers.consumers.0.queue",
      "applications.api.architecture.workers.entry.file",
    ]));
    Object.assign(architecture.modules.orders, { applicationExports: ["confirm"] });
    expect(validateRepositoryModelConfig(config).length).toBeGreaterThan(0);
  });
});

describe("independent runtime findings", () => {
  it("accepts verified entries including two worker identities on one queue", () => {
    const input = fixture();
    input.architecture.workers!.consumers.push({ id: "mail-confirmation", queue: "mail", handler: { module: "orders", export: "confirm" } });
    expect(evaluation(input, { facts(facts) {
      facts.workers.registrations.push({ ...facts.workers.registrations[0], id: "mail-confirmation", line: 3 });
    } })).toEqual({ findings: [], unknown: [] });
  });

  it.each<[string, Change]>([
    ["SCHEDULE-001", (facts, { schedule }) => { facts.files = facts.files.filter((file) => file !== schedule); }],
    ["WORKER-011", (facts, { bootstrap }) => { facts.files = facts.files.filter((file) => file !== bootstrap); }],
    ["SCHEDULE-002", (facts) => { facts.schedule.startup = "missing"; }],
    ["WORKER-002", (facts) => { facts.workers.startup = "missing"; }],
    ["SCHEDULE-005", (facts) => { facts.schedule.registrations[0].schedule!.time = "09:00"; }],
    ["SCHEDULE-010", (facts) => { facts.schedule.registrations[0].schedule!.timeZone = "UTC"; }],
    ["WORKER-005", (facts) => { facts.workers.registrations[0].queue = "orders"; }],
    ["SCHEDULE-004", (facts) => { facts.schedule.registrations[0].handler!.export = "confirm"; }],
    ["WORKER-004", (facts) => { facts.workers.registrations[0].handler!.path = handlerPath.replace("index.ts", "application/confirm.ts"); }],
    ["SCHEDULE-006", (facts) => { facts.schedule.startupCalls = 2; }],
    ["WORKER-006", (facts) => { facts.workers.registrations.push({ ...facts.workers.registrations[0], line: 3 }); }],
    ["SCHEDULE-008", (facts) => { facts.schedule.registrations = []; }],
    ["WORKER-008", (facts) => { facts.workers.registrations = []; }],
    ["SCHEDULE-009", (facts) => { facts.schedule.registrations.push({ ...facts.schedule.registrations[0], id: "unconfigured" }); }],
    ["WORKER-009", (facts) => { facts.workers.registrations.push({ ...facts.workers.registrations[0], id: "unconfigured" }); }],
  ])("diagnoses %s on its own", (code, facts) => {
    const actual = codes(evaluation(fixture(), { facts }).findings);
    // Both mechanisms deliberately use the same bootstrap source.
    const expected = code === "WORKER-011" ? ["SCHEDULE-011", "WORKER-011"] : [code];
    expect(actual).toEqual(expected);
  });

  it("checks inactive registration separately from active placement", () => {
    const input = fixture();
    delete input.architecture.schedule;
    const { findings } = evaluation(input, { facts(facts) {
      facts.workers.registrations.push({ ...facts.workers.registrations[0], path: `${root}/src/modules/orders/duplicate.ts` });
    } });
    expect(codes(findings)).toEqual(["SCHEDULE-007", "WORKER-003"]);
  });

  it("reports a custom recurring clock as misplaced or unselected without requiring job identity", () => {
    const placed = evaluation(fixture(), { facts(facts, { schedule }) {
      facts.schedule.registrations.push({ path: schedule, customRecurringClock: true, id: null });
    } });
    expect(placed).toMatchObject({ findings: [], unknown: [] });
    const active = evaluation(fixture(), { facts(facts) {
      facts.schedule.registrations.push({ path: `${root}/src/modules/vault/vault-routes.ts`, line: 12, column: 3,
        customRecurringClock: true, id: null, handler: null });
    } });
    expect(codes(active.findings)).toContain("SCHEDULE-003");
    expect(codes(active.findings)).not.toContain("SCHEDULE-009");

    const input = fixture();
    delete input.architecture.schedule;
    const inactive = evaluation(input, { facts(facts) {
      facts.schedule.registrations.push({ path: `${root}/src/modules/vault/vault-routes.ts`, line: 12, column: 3,
        customRecurringClock: true, id: null, handler: null });
    } });
    expect(codes(inactive.findings)).toContain("SCHEDULE-007");
  });

  it("keeps misplaced registration and undeclared task findings independent", () => {
    const result = evaluation(fixture(), { facts(facts) {
      facts.schedule.registrations.push({ path: `${root}/src/modules/vault/schedule.ts`, line: 12, column: 3,
        id: "unlisted-cleanup", handler: { path: handlerPath, export: "expire" }, schedule: { everyMs: 30000 } });
    } });
    expect(codes(result.findings)).toContain("SCHEDULE-003");
    expect(codes(result.findings)).toContain("SCHEDULE-009");
  });

  it("leaves dynamic timezone unknown while still diagnosing the known timing mismatch", () => {
    const { findings, unknown } = evaluation(fixture(), { facts(facts) {
      const row = facts.schedule.registrations[0];
      row.schedule = { time: "09:00", timeZone: null };
      facts.schedule.incomplete = [{ ...row, fields: ["timeZone"], reason: "dynamic" }];
    } });
    expect(codes(findings)).toEqual(["SCHEDULE-005"]);
    expect(codes(unknown)).toEqual(["SCHEDULE-010"]);
  });

  it("restricts queue libraries to adapters and wiring, including independently configured packages", () => {
    const base = `${root}/src/modules/orders`;
    const { findings } = evaluation(fixture(), { options(options) {
      options.graph.edges = [
        { path: `${base}/application/confirm.ts`, specifier: "redis" },
        { path: `${base}/infrastructure/adapters/worker.ts`, specifier: "redis" },
        { path: `${root}/src/app/plugins/broker.ts`, specifier: "bullmq/worker" },
      ];
    } });
    expect(findings).toMatchObject([{ ruleId: "WORKER-010", path: `${base}/application/confirm.ts` }]);
  });

  it("checks the selected custom adapter file and factory as independent requirements", () => {
    const input = fixture();
    const adapter = { kind: "custom" as const, file: "src/app/plugins/local-worker-adapter.ts", export: "createLocalWorkers" };
    input.architecture.workers!.adapter = adapter;
    const mismatched = evaluation(input, { facts(facts, { bootstrap }) {
      facts.workers.adapterBindings = [{ path: bootstrap, adapter: { path: `${root}/${adapter.file}`, export: "createOtherWorkers" } }];
    } });
    expect(codes(mismatched.findings)).toEqual(["WORKER-012", "WORKER-013"]);
    expect(evaluation(input, { facts(facts, { bootstrap }) {
      facts.files.push(`${root}/${adapter.file}`);
      facts.workers.adapterBindings = [{ path: bootstrap, adapter: { path: `${root}/${adapter.file}`, export: adapter.export } }];
    } })).toEqual({ findings: [], unknown: [] });
  });
});
