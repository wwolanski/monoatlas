/*
 * @scenario-id monoatlas-analyzer-repository-provider-pool
 * @targets package:analyzer
 * @scenario preserves input order and context values in serial and parallel runs
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: preserves input order and context values in serial and parallel runs
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { afterEach, describe, it, vi } from "vitest";

import { scheduleProviderWork } from "../../../src/features/analysis/composition/workflow-state/work-scheduler.js";
import { admittedWorkerCount, executionSettings, workspaceProviderCapacity } from "../../../src/features/analysis/domain/provider-capacity.js";
import { isProviderOutput, isProviderReply, isProviderRequest } from "../../../src/features/analysis/domain/provider-protocol.js";
import { startWorker } from "../../../src/features/analysis/infrastructure/adapters/out/repository/provider-pool-adapter.js";
import { checkResources } from "../../../src/features/analysis/infrastructure/repository/check-resources.js";

const compositionWorker = new URL("../../../dist/features/analysis/composition/workspace-provider-worker.js", import.meta.url);
const fixtureURL = fileURLToPath(new URL("../../fixtures/provider-pool-worker.ts", import.meta.url));
const temporaryRoots: string[] = [];

type PoolTasks = Parameters<typeof scheduleProviderWork>[0]["tasks"];
interface FixturePool {
  tasks: PoolTasks;
  execution?: Parameters<typeof executionSettings>[0] & { custom?: boolean };
  signal?: Partial<AbortSignal>;
  workerURL?: string | URL;
}

function outputOf({ output }: { output?: unknown }) {
  assert(output && typeof output === "object");
  return output as Record<string, unknown> & {
    server: { applications: unknown[] }; capabilities: { status: string };
    errors: { message: string }[]; record: { status: string };
  };
}

async function runWorkspaceProviderPool({ tasks, execution, signal, workerURL = fixtureURL }: FixturePool) {
  const settings = executionSettings(execution);
  return scheduleProviderWork({
    tasks: tasks.map(task => ({
      ...task,
      inputDigest: createHash("sha256").update(JSON.stringify(task)).digest("hex"),
    })),
    capacity: admittedWorkerCount(settings),
    timeoutMs: settings.timeoutMs,
    signal: signal as AbortSignal | undefined,
    launch: request => startWorker({ ...request, settings, workerURL }),
  });
}

function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-provider-pool-"));
  temporaryRoots.push(root);
  return root;
}

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitFor(predicate: () => boolean, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await wait(10);
  }
  throw new Error(`Condition was not reached within ${timeoutMs} ms.`);
}

function events(filename: string) {
  return fs.existsSync(filename) ? fs.readFileSync(filename, "utf8").trim().split("\n").filter(Boolean) : [];
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("runWorkspaceProviderPool", () => {
  it("preserves input order and context values in serial and parallel runs", async () => {
    const tasks = ["slow", "fast", "middle"].map((value, index) => ({
      id: "system",
      context: {
        value,
        delayMs: [100, 5, 30][index],
        analysisScope: { selectedWorkspaceIds: ["workspace-a"] },
        timeoutMs: 321,
        signal: new AbortController().signal,
        callback() {},
        write() {},
        writeOutput() {},
        resolverContext: { cache() {} },
        nested: { callback() {} },
        lookup: new Map([["file.ts", { options: { strict: true }, fileNames: ["file.ts"] }]]),
      },
    }));
    const serial = await runWorkspaceProviderPool({ tasks, execution: { concurrency: 1 }, workerURL: fixtureURL });
    const parallel = await runWorkspaceProviderPool({ tasks, execution: { concurrency: 3 }, workerURL: fixtureURL });

    const summarize = (results: Awaited<ReturnType<typeof scheduleProviderWork>>) => results.map(({ id, output, error }) => ({ id, output, error }));
    assert.deepEqual(summarize(serial), summarize(parallel));
    assert.deepEqual(serial.map((result) => outputOf(result).value), ["slow", "fast", "middle"]);
    assert.deepEqual(outputOf(serial[0]).analysisScope, { selectedWorkspaceIds: ["workspace-a"] });
    assert.equal(outputOf(serial[0]).timeoutMs, 321);
    assert.equal(outputOf(serial[0]).controlFieldsOmitted, true);
    assert.equal(outputOf(serial[0]).functionRemoved, true);
    assert.equal(outputOf(serial[0]).nestedFunctionRemoved, true);
    assert.equal(outputOf(serial[0]).mapPreserved, true);
    assert.deepEqual(outputOf(serial[0]).mapEntries, [["file.ts", { options: { strict: true }, fileNames: ["file.ts"] }]]);
    assert.equal(typeof serial[0].performance!.durationMs, "number");
  });

  it("does not reuse parent eval or print arguments in provider workers", async () => {
    const root = temporaryRoot();
    const marker = path.join(root, "parent-eval-ran");
    const expression = `require("node:fs").appendFileSync(${JSON.stringify(marker)}, "executed\\n")`;
    const originalExecArgv = [...process.execArgv];
    process.execArgv.splice(
      0,
      process.execArgv.length,
      ...originalExecArgv,
      "--eval",
      expression,
      `--eval=${expression}`,
      "-e",
      expression,
      `-e=${expression}`,
      "--print",
      expression,
      `--print=${expression}`,
      "-p",
      expression,
      `-p=${expression}`,
      "-p",
      "-e",
      expression,
      "-e",
      "--print",
      expression,
      "-pe",
      expression,
      "-ep",
      expression,
      "--trace-warnings",
    );
    try {
      const [result] = await runWorkspaceProviderPool({
        tasks: [{ id: "system", context: { value: "worker-module-loaded" } }],
        workerURL: fixtureURL,
      });
      assert.equal(result.error, undefined);
      assert.equal(outputOf(result).value, "worker-module-loaded");
      assert.equal(fs.existsSync(marker), false);
    } finally {
      process.execArgv.splice(0, process.execArgv.length, ...originalExecArgv);
    }
  });

  it("limits active workers to the concurrency and memory reservation", async () => {
    const root = temporaryRoot();
    const eventLog = path.join(root, "events.log");
    const tasks = ["a", "b", "c", "d"].map((value) => ({
      id: "tools",
      context: { value, delayMs: 60, eventLog },
    }));
    const results = await runWorkspaceProviderPool({
      tasks,
      execution: { concurrency: 4, memoryBudgetMb: 2048, workerMemoryMb: 1024 },
      workerURL: fixtureURL,
    });

    const active = new Set();
    let maximum = 0;
    for (const event of events(eventLog)) {
      const [verb, value] = event.split(":");
      if (verb === "start") active.add(value);
      else active.delete(value);
      maximum = Math.max(maximum, active.size);
    }
    assert.equal(maximum, 2);
    assert.equal(results.every((result) => !result.error), true);
    assert.deepEqual(results.map((result) => outputOf(result).value), ["a", "b", "c", "d"]);
  });

  it("rejects impossible memory reservations before starting workers", async () => {
    await assert.rejects(
      runWorkspaceProviderPool({ tasks: [{ id: "system", context: {} }],
        execution: { memoryBudgetMb: 512, workerMemoryMb: 1024 }, workerURL: fixtureURL }),
      /cannot support one provider worker/,
    );
    await assert.rejects(
      runWorkspaceProviderPool({ tasks: [], execution: { concurrency: 0 } }),
      /concurrency must be a positive integer/,
    );
    await assert.rejects(
      runWorkspaceProviderPool({ tasks: [], execution: { custom: true } }),
      /Unknown provider execution setting/,
    );
  });

  it("rejects malformed abort signals before starting workers", async () => {
    const root = temporaryRoot();
    const eventLog = path.join(root, "events.log");
    await assert.rejects(
      runWorkspaceProviderPool({
        tasks: [{ id: "system", context: { eventLog } }],
        signal: { aborted: false, addEventListener() {} },
        workerURL: fixtureURL,
      }),
      /Provider pool signal must be an AbortSignal/,
    );
    assert.equal(fs.existsSync(eventLog), false);
  });

  it("rejects overflowing timer values and accepts the Node timer boundary", async () => {
    await assert.rejects(
      runWorkspaceProviderPool({ tasks: [], execution: { timeoutMs: 2_147_483_648 } }),
      /timeoutMs must not exceed 2147483647 ms/,
    );
    const [result] = await runWorkspaceProviderPool({
      tasks: [{ id: "system", context: { value: "boundary", delayMs: 5 } }],
      execution: { timeoutMs: 2_147_483_647 },
      workerURL: fixtureURL,
    });
    assert.equal(outputOf(result).value, "boundary");
    assert.equal(result.error, undefined);
  });

  it("dispatches through the real composition worker and reports worker metrics", async () => {
    const root = temporaryRoot();
    const [result] = await runWorkspaceProviderPool({
      workerURL: compositionWorker,
      tasks: [{ id: "system", context: { root, config: { model: {} }, inventory: { files: [] } } }],
    });
    assert.equal(outputOf(result).apiVersion, "monoatlas.system-analysis/v1");
    assert.equal(result.performance!.name, "system");
    assert.equal(typeof result.performance!.cpuUserMicros, "number");
    assert.equal(typeof result.performance!.maxRssKiB, "number");
  });

  it("rejects malformed workspace and observation inputs before calling a provider", async () => {
    const root = temporaryRoot();
    const context = { root, config: { model: {} }, inventory: { files: [] } };
    const results = await runWorkspaceProviderPool({
      workerURL: compositionWorker,
      tasks: [
        { id: "system", context: { ...context, config: [] } },
        { id: "system", context: { ...context, expectedRecordIds: [null] } },
        { id: "system", context: { ...context, inventory: { files: [false] } } },
      ],
    });
    for (const result of results) {
      assert.equal(result.error?.code, "PROVIDER_ERROR");
      assert.match(result.error.message, /Invalid .*context/);
      assert.equal(result.output, undefined);
    }
  });

  it("serializes the visible range of typed arrays and data views", async () => {
    const values = new Uint16Array([1, 2000, 3]);
    const [result] = await runWorkspaceProviderPool({
      tasks: [{ id: "system", context: { lookup: new Map<string, ArrayBufferView>([
        ["array", values.subarray(1, 2)],
        ["view", new DataView(values.buffer, 2, 2)],
      ]) } }],
    });
    assert.deepEqual(outputOf(result).mapEntries, [
      ["array", new Uint16Array([2000])],
      ["view", new DataView(values.buffer.slice(2, 4))],
    ]);
  });

  it("accepts empty, undeclared and unselected work from each remaining composition provider", async () => {
    const context = {
      root: temporaryRoot(), config: { model: { applications: [], packages: [] },
        tooling: { tools: { eslint: { enabled: false }, knip: { enabled: false }, typecheck: { enabled: false } } } },
      projects: [], inventory: { files: [], nodes: [] }, command: "typecheck",
    };
    const results = await runWorkspaceProviderPool({
      workerURL: compositionWorker,
      tasks: [
        { id: "testing-static", context },
        { id: "servers", context },
        { id: "clients", context: { ...context, clientPart: "native" } },
        { id: "tools", context: { ...context, toolPart: "knip" } },
      ],
    });
    for (const result of results) assert.equal(result.error, undefined);
    assert.equal(outputOf(results[0]).capabilities.status, "not-declared");
    assert.deepEqual(outputOf(results[1]).server.applications, []);
    assert.deepEqual(outputOf(results[2]).execution, []);
    assert.deepEqual(outputOf(results[3]).execution, []);
  });

  it.each([
    { severity: "error", references: [] },
    { severity: null, references: ["base/tsconfig.json"] },
  ])("routes compact TypeScript project jobs through the composition worker with $severity severity", async ({ severity, references }) => {
    const root = temporaryRoot();
    const [result] = await runWorkspaceProviderPool({
      workerURL: compositionWorker,
      tasks: [{ id: "typecheck-project", context: {
        root,
        job: { projectId: path.join(root, "tsconfig.json"), options: {}, references,
          owner: { kind: "repository" }, controls: {}, severity, paths: [], identity: null },
        timeoutMs: 321,
        compiler: { version: "5.9.3", binary: path.join(root, "tsc") },
      } }],
    });

    assert.equal(result.error, undefined);
    assert.equal(outputOf(result).projectId, path.join(root, "tsconfig.json"));
    assert.match(outputOf(result).errors[0].message, /verified TypeScript 7\.0\.2 compiler binary/);
    assert.equal(outputOf(result).record.status, "failed");
  });

  it("reports crashes, OOM and bounded captured output as errors", async () => {
    const [crash, oom, flood] = await runWorkspaceProviderPool({
      tasks: ["crash", "oom", "flood-crash"].map((behavior) => ({ id: "clients", context: { behavior } })),
      execution: { concurrency: 3 },
      workerURL: fixtureURL,
    });
    assert.equal(crash.error!.code, "PROVIDER_WORKER_CRASH");
    assert.equal(oom.error!.code, "PROVIDER_WORKER_OOM");
    assert.equal(flood.error!.code, "PROVIDER_OUTPUT_OVERFLOW");
    assert.ok(flood.error!.message.length < 5 * 1024);
    assert.equal("output" in crash, false);
  });

  it("times out a running worker and cleans up its process tree", async () => {
    const [result] = await runWorkspaceProviderPool({
      tasks: [{ id: "system", context: { behavior: "hang" } }],
      execution: { timeoutMs: 350 },
      workerURL: fixtureURL,
    });
    assert.equal(result.error!.code, "PROVIDER_TIMEOUT");
  });

  it("cancels running and queued work while retaining completed peers", async () => {
    const root = temporaryRoot();
    const eventLog = path.join(root, "events.log");
    const controller = new AbortController();
    const pending = runWorkspaceProviderPool({
      tasks: [
        { id: "system", context: { value: "done", delayMs: 20, eventLog } },
        { id: "system", context: { value: "running", delayMs: 10_000, eventLog } },
        { id: "system", context: { value: "queued", eventLog } },
      ],
      execution: { concurrency: 1 },
      signal: controller.signal,
      workerURL: fixtureURL,
    });
    await waitFor(() => events(eventLog).includes("start:running"));
    controller.abort();
    const results = await pending;

    assert.equal(outputOf(results[0]).value, "done");
    assert.equal(results[1].error!.code, "PROVIDER_CANCELLED");
    assert.equal(results[2].error!.code, "PROVIDER_CANCELLED");
    assert.equal(events(eventLog).includes("start:queued"), false);
  });

  it("kills descendants before reporting a completed worker", async () => {
    const root = temporaryRoot();
    const marker = path.join(root, "orphan.txt");
    const [result] = await runWorkspaceProviderPool({
      tasks: [{ id: "system", context: { behavior: "descendant", marker } }],
      workerURL: fixtureURL,
    });
    await wait(500);
    assert.equal(outputOf(result).value, "system");
    assert.equal(fs.existsSync(marker), false);
  });
});

describe("single leased provider", () => {
  function launch(context: Record<string, unknown>, options = {}) {
    return startWorker({
      workerURL: fixtureURL, task: { id: "system", context },
      settings: executionSettings({ timeoutMs: 5000, workerMemoryMb: 128 }),
      runId: "run", workId: "work", attempt: 1, inputDigest: "digest", ...options,
    });
  }

  it.each([
    ["foreign", "PROVIDER_PROTOCOL"],
    ["invalid", "PROVIDER_PROTOCOL"],
    ["disconnect", "PROVIDER_DISCONNECT"],
    ["lost", "PROVIDER_WORKER_LOST"],
    ["flood", "PROVIDER_OUTPUT_OVERFLOW"],
  ])("rejects %s and confirms cleanup separately", async (behavior, code) => {
    const handle = launch({ behavior });
    assert.equal((await handle.promise).error!.code, code);
    await handle.cleanup;
  });

  it("reports startup and serialization failures independently", async () => {
    const invalid = launch({}, { workerURL: null });
    assert.equal((await invalid.promise).error!.code, "PROVIDER_WORKER_START");
    await invalid.cleanup;
    const unserializable = launch({ value: Symbol("not cloneable") });
    assert.equal((await unserializable.promise).error!.code, "PROVIDER_SERIALIZATION");
    await unserializable.cleanup;
  });

  it("retains the first identical reply and rejects contradictory delivery", async () => {
    const same = launch({ behavior: "duplicate" });
    assert.equal(outputOf((await same.promise)).value, "system");
    await same.cleanup;
    const different = launch({ behavior: "contradiction" });
    assert.equal(outputOf((await different.promise)).value, "system");
    await assert.rejects(different.cleanup, { code: "PROVIDER_PROTOCOL" });
  });

  it("does not spawn for expired or cancelled leases", async () => {
    const expired = launch({}, { deadlineMs: 0 });
    const cancelled = launch({}, { signal: AbortSignal.abort() });
    assert.equal(expired.resourceId, undefined);
    assert.equal(cancelled.resourceId, undefined);
    assert.equal((await expired.promise).error!.code, "PROVIDER_TIMEOUT");
    assert.equal((await cancelled.promise).error!.code, "PROVIDER_CANCELLED");
  });

  it.skipIf(process.platform === "win32")("waits for registration before dispatch and retires after cleanup", async () => {
    const eventLog = path.join(temporaryRoot(), "events.log");
    const registered = Promise.withResolvers<void>();
    const eventsSeen: number[] = [];
    const supervisor = {
      async register(pid: number) { eventsSeen.push(pid); await registered.promise; },
      retire(pid: number) { eventsSeen.push(-pid); },
    };
    const handle = launch({ eventLog }, { supervisor });
    await wait(100);
    assert.deepEqual(events(eventLog), []);
    handle.cancel("PROVIDER_CANCELLED", "Cancelled by test");
    registered.resolve();
    assert.equal((await handle.promise).error!.code, "PROVIDER_CANCELLED");
    await handle.cleanup;
    assert.deepEqual(eventsSeen, [Number(handle.resourceId), -Number(handle.resourceId)]);
    assert.deepEqual(events(eventLog), []);
  });

  it.skipIf(process.platform === "win32")("refuses dispatch when registration fails", async () => {
    const eventLog = path.join(temporaryRoot(), "events.log");
    const supervisor = { register() { return Promise.reject(new Error("Ownership rejected")); } };
    const handle = launch({ eventLog }, { supervisor });
    assert.equal((await handle.promise).error!.code, "PROVIDER_SUPERVISOR");
    await handle.cleanup;
    assert.deepEqual(events(eventLog), []);
  });

  it.skipIf(process.platform === "win32")("escalates ignored TERM and verifies group exit", async () => {
    const handle = launch({ behavior: "ignore" });
    assert.equal(outputOf((await handle.promise)).value, "system");
    await handle.cleanup;
    assert.throws(() => process.kill(-Number(handle.resourceId), 0), { code: "ESRCH" });
  });

  it.skipIf(process.platform === "win32")("waits for delayed group exit after SIGKILL within the cleanup budget", async () => {
    const handle = launch({ behavior: "ignore" });
    const group = -Number(handle.resourceId);
    const kill = process.kill.bind(process);
    let pendingProbes: number | undefined;
    const signalSpy = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
      if (pid === group && signal === "SIGKILL") pendingProbes = 10;
      if (pid === group && signal === 0 && pendingProbes !== undefined && pendingProbes > 0) {
        pendingProbes--;
        return true;
      }
      return kill(pid, signal);
    });
    try {
      assert.equal(outputOf(await handle.promise).value, "system");
      await handle.cleanup;
      assert.equal(pendingProbes, 0);
      assert.throws(() => kill(group, 0), { code: "ESRCH" });
    } finally {
      signalSpy.mockRestore();
    }
  });

  it.skipIf(process.platform === "win32")("reports residual resources on cleanup expiry and withholds retirement", async () => {
    const retired: number[] = [];
    const supervisor = { async register() {}, retire(pid: number) { retired.push(pid); } };
    const handle = launch({ behavior: "ignore" }, { cleanupTimeoutMs: 5, supervisor });
    assert.equal(outputOf((await handle.promise)).value, "system");
    await assert.rejects(handle.cleanup, { code: "PROVIDER_CLEANUP", resourceId: handle.resourceId });
    assert.deepEqual(retired, []);
  });
});

describe("provider output validation", () => {
  const owner = { kind: "application", applicationId: "web", workspaceId: "a" };
  const entry = { owner, status: "disabled", executor: { provider: "eslint" },
    scope: { kind: "paths", paths: [], coverage: "unknown" } };
  const core = { diagnostics: [], errors: [], execution: [entry] };
  const config = { model: { applications: [
    { id: "web", workspaceId: "a", profile: { id: "react-client" } },
    { id: "api", workspaceId: "b", profile: { id: "node-server" } },
  ] } };

  it("rejects foreign attempt identities, contradictory envelopes and invalid metrics", () => {
    const tags = { id: "system", version: "monoatlas.provider/v1", runId: "run", workId: "one", attempt: 1, inputDigest: "digest" } as const;
    const request = { ...tags, type: "run", context: {}, workerMemoryMb: 128 } as const;
    const performance = { name: tags.id, durationMs: 1, cpuUserMicros: 1, cpuSystemMicros: 1, maxRssKiB: 1 };
    const reply = { ...tags, type: "result", performance, ok: true, output: {} };
    assert.equal(isProviderRequest(request), true);
    assert.equal(isProviderRequest({ ...request, id: "foreign" }), false);
    assert.equal(isProviderReply(reply, request), true);
    for (const field of Object.keys(tags)) {
      assert.equal(isProviderReply({ ...reply, [field]: "other" }, request), false);
    }
    assert.equal(isProviderReply({ ...reply, error: {} }, request), false);
    assert.equal(isProviderReply({ ...reply, performance: { ...performance, maxRssKiB: NaN } }, request), false);
  });

  it("checks batch membership while accepting disabled and repository execution", () => {
    assert.equal(isProviderOutput("clients", { config, ownerWorkspaceIds: ["a"] }, core), true);
    assert.equal(isProviderOutput("clients", { config, ownerWorkspaceIds: ["b"] }, core), false);
    assert.equal(isProviderOutput("clients", { config }, { ...core, diagnostics: undefined }), false);
    const tools = { ...core, execution: [{ ...entry, owner: { kind: "repository" } }, { ...entry, status: "not-selected" }],
      performance: { stages: [] }, projects: null, limitations: [] };
    assert.equal(isProviderOutput("tools", { config, analysisScope: { selectedWorkspaceIds: ["b"] } }, tools), true);
  });

  it("requires exactly one application result per selected server", () => {
    const app = { id: "api", owner: { applicationId: "api", workspaceId: "b" }, status: "not-run", findings: [], unknown: [] };
    const output = { ...core, execution: [], unknown: [], limitations: [], server: { portsAndAdapters: {}, applications: [app] } };
    assert.equal(isProviderOutput("servers", { config }, output), true);
    output.server.applications.push(app);
    assert.equal(isProviderOutput("servers", { config }, output), false);
    output.server.applications.length = 0;
    assert.equal(isProviderOutput("servers", { config }, output), false);
  });

  it("checks compiler project, owner and cold fallback against the attempt", () => {
    const job = { projectId: "one", owner };
    const output = { diagnostics: [], errors: [], projectId: "one", record: {
      ...entry, executor: { provider: "typescript", project: "one" },
      scope: { ...entry.scope, kind: "projects", projects: ["one"] },
    } };
    assert.equal(isProviderOutput("typecheck-project", { job }, output), true);
    assert.equal(isProviderOutput("typecheck-project", { job }, { ...output, projectId: "two" }), false);
    output.record.scope.projects = ["two"];
    assert.equal(isProviderOutput("typecheck-project", { job }, output), false);
    const retry = { diagnostics: [], errors: [], projectId: "one", coldFallback: true };
    assert.equal(isProviderOutput("typecheck-project", { job }, retry), true);
    assert.equal(isProviderOutput("typecheck-project", { job, cold: true }, retry), false);
  });

  it("recognizes undeclared static testing but requires the execution records field", () => {
    const output = { records: [], diagnostics: [], unknown: [], capabilities: { status: "not-declared" } };
    assert.equal(isProviderOutput("testing-static", {}, output), true);
    assert.equal(isProviderOutput("testing-static", {}, { ...output, records: null }), false);
  });
});

describe("default check resources", () => {
  const host = { processors: 20, availableMb: 20_000, totalMb: 32_000 };

  it("reserves CPU and RAM for other processes and respects constrained memory", () => {
    assert.deepEqual(checkResources({}, host).execution, { concurrency: 3, memoryBudgetMb: 12000, workerMemoryMb: 3072 });
    assert.equal(checkResources({}, { ...host, processors: 4 }).execution.concurrency, 3);
    assert.equal(checkResources({}, { ...host, processors: 1 }).execution.concurrency, 1);
    const limited = checkResources({}, { ...host, totalMb: 4096 }).execution;
    assert.equal(limited.memoryBudgetMb, 2048);
    assert.equal(limited.workerMemoryMb, 2048);
    assert.equal(limited.concurrency, 1);
    assert.equal(checkResources({}, { ...host, availableMb: 1200 }).execution.concurrency, 1);
  });

  it("fills omitted limits independently and honors explicit budgets, timeouts and worker counts", () => {
    const manual = { concurrency: 8, memoryBudgetMb: 1024, workerMemoryMb: 512, timeoutMs: 456 };
    assert.deepEqual(checkResources(manual, host).execution, manual);
    assert.equal(workspaceProviderCapacity(checkResources(manual, host).execution), 2);
    assert.deepEqual(checkResources({ memoryBudgetMb: 512 }, host).execution,
      { concurrency: 1, memoryBudgetMb: 512, workerMemoryMb: 512 });
    assert.equal(workspaceProviderCapacity(checkResources({ concurrency: 8, memoryBudgetMb: 6143 }, host).execution), 1);
    assert.equal(workspaceProviderCapacity(checkResources({ concurrency: 8, memoryBudgetMb: 6144 }, host).execution), 2);
    assert.equal(checkResources({ concurrency: 3 }, host).execution.concurrency, 3);
    assert.equal(checkResources({ workerMemoryMb: 2048 }, host).execution.concurrency, 5);
    assert.throws(() => workspaceProviderCapacity(checkResources({ memoryBudgetMb: 512, workerMemoryMb: 1024 }, host).execution),
      /512 MiB.*1024 MiB.*--memory-budget.*--worker-memory/);
    const constrained = checkResources({ workerMemoryMb: 4096 }, { ...host, availableMb: 5000 });
    assert.throws(() => workspaceProviderCapacity(constrained.execution), /3000 MiB.*4096 MiB.*--memory-budget/);
    assert.equal(workspaceProviderCapacity({ memoryBudgetMb: 4096, workerMemoryMb: 4096 }), 1);
  });
});
