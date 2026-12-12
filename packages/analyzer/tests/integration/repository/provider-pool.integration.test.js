/*
 * @scenario-id monoatlas-analyzer-repository-provider-pool
 * @targets package:analyzer
 * @scenario preserves input order and context values in serial and parallel runs
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: preserves input order and context values in serial and parallel runs
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { afterEach, describe, it } from "vitest";

import { checkResources } from "../../../src/features/analysis/infrastructure/adapters/out/repository/check-resources.js";
import { runWorkspaceProviderPool, workspaceProviderCapacity } from "../../../src/features/analysis/infrastructure/adapters/out/repository/provider-pool.js";

const compositionWorker = new URL("../../../src/features/analysis/composition/workspace-provider-worker.js", import.meta.url);
const fixtureURL = fileURLToPath(new URL("../../fixtures/provider-pool-worker.js", import.meta.url));
const temporaryRoots = [];

function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-provider-pool-"));
  temporaryRoots.push(root);
  return root;
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitFor(predicate, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await wait(10);
  }
  throw new Error(`Condition was not reached within ${timeoutMs} ms.`);
}

function events(filename) {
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

    const summarize = (results) => results.map(({ id, output, error }) => ({ id, output, error }));
    assert.deepEqual(summarize(serial), summarize(parallel));
    assert.deepEqual(serial.map((result) => result.output.value), ["slow", "fast", "middle"]);
    assert.deepEqual(serial[0].output.analysisScope, { selectedWorkspaceIds: ["workspace-a"] });
    assert.equal(serial[0].output.timeoutMs, 321);
    assert.equal(serial[0].output.controlFieldsOmitted, true);
    assert.equal(serial[0].output.functionRemoved, true);
    assert.equal(serial[0].output.nestedFunctionRemoved, true);
    assert.equal(serial[0].output.mapPreserved, true);
    assert.deepEqual(serial[0].output.mapEntries, [["file.ts", { options: { strict: true }, fileNames: ["file.ts"] }]]);
    assert.equal(typeof serial[0].performance.durationMs, "number");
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
      assert.equal(result.output.value, "worker-module-loaded");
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
    assert.deepEqual(results.map((result) => result.output.value), ["a", "b", "c", "d"]);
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
    assert.equal(result.output.value, "boundary");
    assert.equal(result.error, undefined);
  });

  it("dispatches through the real composition worker and reports worker metrics", async () => {
    const root = temporaryRoot();
    const [result] = await runWorkspaceProviderPool({
      workerURL: compositionWorker,
      tasks: [{ id: "system", context: { root, config: { model: {} }, inventory: { files: [] } } }],
    });
    assert.equal(result.output.apiVersion, "monoatlas.system-analysis/v1");
    assert.equal(result.performance.name, "system");
    assert.equal(typeof result.performance.cpuUserMicros, "number");
    assert.equal(typeof result.performance.maxRssKiB, "number");
  });

  it("routes compact TypeScript project jobs through the composition worker", async () => {
    const root = temporaryRoot();
    const [result] = await runWorkspaceProviderPool({
      workerURL: compositionWorker,
      tasks: [{ id: "typecheck-project", context: {
        root,
        job: { projectId: path.join(root, "tsconfig.json"), options: {}, references: [],
          owner: { kind: "repository" }, controls: {}, severity: "error", paths: [], identity: null },
        timeoutMs: 321,
        compiler: { version: "5.9.3", binary: path.join(root, "tsc") },
      } }],
    });

    assert.equal(result.error, undefined);
    assert.equal(result.output.projectId, path.join(root, "tsconfig.json"));
    assert.match(result.output.errors[0].message, /verified TypeScript 7\.0\.2 compiler binary/);
    assert.equal(result.output.record.status, "failed");
  });

  it("reports crashes, OOM and bounded captured output as errors", async () => {
    const [crash, oom, flood] = await runWorkspaceProviderPool({
      tasks: ["crash", "oom", "flood-crash"].map((behavior) => ({ id: "clients", context: { behavior } })),
      execution: { concurrency: 3 },
      workerURL: fixtureURL,
    });
    assert.equal(crash.error.code, "PROVIDER_WORKER_CRASH");
    assert.equal(oom.error.code, "PROVIDER_WORKER_OOM");
    assert.equal(flood.error.code, "PROVIDER_WORKER_CRASH");
    assert.ok(flood.error.message.length < 5 * 1024);
    assert.equal("output" in crash, false);
  });

  it("times out a running worker and cleans up its process tree", async () => {
    const [result] = await runWorkspaceProviderPool({
      tasks: [{ id: "system", context: { behavior: "hang" } }],
      execution: { timeoutMs: 350 },
      workerURL: fixtureURL,
    });
    assert.equal(result.error.code, "PROVIDER_TIMEOUT");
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

    assert.equal(results[0].output.value, "done");
    assert.equal(results[1].error.code, "PROVIDER_CANCELLED");
    assert.equal(results[2].error.code, "PROVIDER_CANCELLED");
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
    assert.equal(result.output.value, "system");
    assert.equal(fs.existsSync(marker), false);
  });
});

describe("default check resources", () => {
  const host = { processors: 20, availableMb: 20_000, totalMb: 32_000 };

  it("reserves CPU and RAM for other processes and respects constrained memory", () => {
    assert.deepEqual(checkResources({}, host).execution, { concurrency: 11, memoryBudgetMb: 12000, workerMemoryMb: 1024 });
    assert.equal(checkResources({}, { ...host, processors: 4 }).execution.concurrency, 3);
    assert.equal(checkResources({}, { ...host, processors: 1 }).execution.concurrency, 1);
    const limited = checkResources({}, { ...host, totalMb: 4096 }).execution;
    assert.equal(limited.memoryBudgetMb, 2048);
    assert.equal(limited.concurrency, 2);
    assert.equal(checkResources({}, { ...host, availableMb: 1200 }).execution.concurrency, 1);
  });

  it("fills omitted limits independently and honors explicit budgets, timeouts and worker counts", () => {
    const manual = { concurrency: 8, memoryBudgetMb: 1024, workerMemoryMb: 512, timeoutMs: 456 };
    assert.deepEqual(checkResources(manual, host).execution, manual);
    assert.equal(workspaceProviderCapacity(checkResources(manual, host).execution), 2);
    assert.equal(checkResources({ memoryBudgetMb: 2048 }, host).execution.concurrency, 2);
    assert.equal(checkResources({ concurrency: 3 }, host).execution.concurrency, 3);
    assert.equal(checkResources({ workerMemoryMb: 2048 }, host).execution.concurrency, 5);
    assert.throws(() => workspaceProviderCapacity(checkResources({ memoryBudgetMb: 512, workerMemoryMb: 1024 }, host).execution));
  });
});
