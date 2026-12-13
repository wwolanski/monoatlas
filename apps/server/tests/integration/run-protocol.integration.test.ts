/*
 * @scenario-id server-workspace-run-protocol
 * @targets application:server
 * @scenario retains a bounded event suffix and reconciles negotiated command outcomes
 * @flow Command admission → child IPC → event page and terminal status → process cleanup.
 * @expect cancellation and loss are visible independently of output, finality and process status
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { RunEvent } from "@monoatlas/analyzer/run-events";
import { afterEach, test } from "vitest";

import { monitorWindowsTermination } from "../../src/shared/process-supervisor.ts";
import { RunHistory } from "../../src/shared/run-history.ts";
import { RequestConflictError, WorkspaceRunManager } from "../../src/shared/run-manager.ts";

const handles: { manager: WorkspaceRunManager; root: string }[] = [];
afterEach(async () => {
  for (const { manager, root } of handles.splice(0)) {
    await manager.close();
    await rm(root, { force: true, recursive: true });
  }
});

async function fixture(source: string, runTimeoutMs = 3000) {
  const root = await mkdtemp(join(tmpdir(), "monoatlas-ipc-test-"));
  const cliPath = join(root, "cli.mjs");
  await writeFile(cliPath, source);
  const manager = new WorkspaceRunManager({ repositoryRoot: root, cliPath, runTimeoutMs });
  await manager.initialize();
  handles.push({ manager, root });
  return manager;
}

function progress(runId: string, seq: number): RunEvent {
  return {
    apiVersion: "monoatlas.run-event/v1", runId, type: "CANCEL_REJECTED", seq, eventId: "e" + seq,
    origin: "root", elapsedMs: seq, causeId: "e1", reason: "COMMIT_STARTED",
  };
}

test("pages contiguous rows with a single leading gap and drains a lost tail", () => {
  const id = randomUUID();
  const history = new RunHistory(id);
  history.ready(true);
  for (const seq of [4, 5, 5, 8]) history.accept(progress(id, seq));
  history.lose(9, 9);
  history.seal();
  const first = history.page(0, 100);
  assert.deepEqual(first.gap, { from: 1, to: 3 });
  assert.deepEqual(first.events.map(({ seq }) => seq), [4, 5]);
  assert.equal(first.nextAfter, 5);
  const second = history.page(first.nextAfter, 100);
  assert.deepEqual(second.gap, { from: 6, to: 7 });
  assert.equal(second.nextAfter, 8);
  const tail = history.page(second.nextAfter, 100);
  assert.deepEqual(tail.gap, { from: 9, to: 9 });
  assert.equal(tail.nextAfter, tail.highWatermark);
  assert.equal(tail.terminal, true);
  assert.equal(history.channel, "interrupted");
  assert.throws(() => history.page(10, 1), RangeError);
});

test("bounds retained rows by count, enforces order and detects changed duplicates", () => {
  const id = randomUUID();
  const history = new RunHistory(id);
  history.ready(true);
  for (let seq = 2; seq <= 2001; seq += 1) history.accept(progress(id, seq));
  assert.equal(history.page(0, 500).firstAvailable, 2);
  history.accept(progress(id, 2002));
  assert.equal(history.page(0, 500).firstAvailable, 3);
  history.accept({ ...progress(id, 2002), elapsedMs: 2003 });
  assert.equal(history.channel, "interrupted");
  assert.equal(history.summary().protocolFault, true);
  assert.equal(history.page(2002, 1).highWatermark, 2002);
});

test("reserves synchronously, detects exact stdin and argument changes, then drains shutdown during admission", async () => {
  const manager = await fixture('throw new Error("should not start")');
  const request = randomUUID();
  const admission = manager.create(["a", "B"], undefined, request);
  assert.equal(manager.lookup(request), "pending");
  assert.equal(manager.create(["a", "B"], undefined, request), admission);
  const conflict = assert.rejects(manager.create(["a", "B"], "", request), RequestConflictError);
  const reordered = assert.rejects(manager.create(["B", "a"], undefined, request), RequestConflictError);
  const closing = manager.close();
  const run = await admission;
  await Promise.all([closing, conflict, reordered]);
  assert.equal(run.state, "cancelled");
  assert.equal(run.cancellation?.cause, "shutdown");
  assert.equal(run.child, undefined);
  await assert.rejects(manager.create(["check"]), /shutting down/);
});

const negotiatedCli = `
  const apiVersion = "monoatlas.run-ipc/v1";
  const mode = process.argv[2];
  process.send({ apiVersion, type: "HELLO", versions: [mode === "mismatch" ? 9 : 1] });
  process.on("message", frame => {
    const { runId } = frame;
    const send = payload => process.send({ apiVersion, runId, ...payload });
    if (frame.type === "START") {
      send({ type: "READY", eligible: true });
      const event = { apiVersion: "monoatlas.run-event/v1", type: "RUN_OPENED", command: "check",
        runId, eventId: "e1", origin: "root", elapsedMs: 0, seq: 1 };
      send({ type: "EVENT", event });
      if (mode === "wrong-id") {
        send({ type: "LOSS", runId: "00000000-0000-0000-0000-000000000000", first: 2, last: 20 });
        process.disconnect();
        return;
      }
      if (mode === "cancel") return;
      send({ type: "EVENT", event: { ...event, type: "RUN_TERMINATED", outcome: "completed",
        reason: "COMPLETED", eventId: "e2", seq: 2, causeId: "e1" } });
      if (mode !== "no-final") {
        const final = { apiVersion: "monoatlas.run-final/v1", runId, kind: "committed", seq: 2, outcome: "completed",
          command: "check", reportVersion: "monoatlas.analysis/v2", status: "observed", ok: true,
          diagnostics: {error: 0, warning: 0, info: 0}, analysisErrors: 0, unknown: 0, selectedOwners: 1,
          omittedOwners: 0, coverageGaps: 0, freshness: "current", evidenceFingerprint: null, limitations: [] };
        send({ type: "FINAL", final });
        send({ type: "FINAL", final });
        if (mode === "conflict") send({ type: "FINAL", final: { ...final, selectedOwners: 9 } });
      }
      if (mode !== "late") process.disconnect();
    } else if (frame.type === "SEND_LATE_EVENT") {
      send({ type: "EVENT", event: { apiVersion: "monoatlas.run-event/v1", type: "CANCEL_REJECTED", runId,
        seq: 3, eventId: "e3", causeId: "e2", elapsedMs: 1, origin: "root", reason: "COMMIT_STARTED" } });
    } else if (frame.type === "SEND_LATE_LOSS") {
      send({ type: "LOSS", first: 3, last: 4 });
    } else if (frame.type === "CANCEL") {
      send({ type: "CANCEL_ACK", accepted: mode !== "late", reason: mode === "late" ? "COMMIT_STARTED" : "CANCELLED" });
      process.disconnect();
    }
  });
`;

test("treats a terminal event, committed summary, incompatible CLI and invalid identity independently", async () => {
  const manager = await fixture(negotiatedCli);
  for (const mode of ["success", "conflict", "no-final", "wrong-id", "mismatch"]) {
    const run = await manager.create([mode]);
    await run.settled;
    const { channel, final, protocolFault } = run.events.summary();
    assert.equal(run.exitCode, 0);
    if (mode === "success" || mode === "conflict") {
      assert.equal(channel, "complete");
      assert.equal(final?.kind, "committed");
      assert.equal(final.selectedOwners, 1);
      assert.equal(Boolean(protocolFault), mode === "conflict");
    } else {
      assert.equal(channel, mode === "mismatch" ? "unavailable" : "interrupted");
      assert.equal(final, undefined);
      if (mode === "wrong-id") assert.equal(run.events.page(0, 100).highWatermark, 1);
    }
  }
});

async function until(predicate: () => boolean) {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail("CLI did not reach expected state");
}

test("retains first cause and cancellation acknowledgement, preserving an already committed result", async () => {
  const manager = await fixture(negotiatedCli);
  for (const mode of ["cancel", "late"]) {
    const run = await manager.create([mode]);
    await until(() => run.events.channel === (mode === "late" ? "complete" : "streaming"));
    manager.cancel(run);
    manager.cancel(run, "shutdown");
    await run.settled;
    assert.equal(run.cancellation?.cause, "user");
    assert.equal(run.cancellation?.acknowledgement?.accepted, mode === "cancel");
    assert.equal(run.cancellation?.cleanup, "confirmed");
    assert.equal(run.state, mode === "late" ? "completed" : "cancelled");
    assert.equal(run.events.channel, mode === "late" ? "complete" : "interrupted");
  }
});

test.skipIf(process.platform === "win32")("supervises independent worker groups after CLI crash, cancellation and forced shutdown", async () => {
  const grandchild = 'setInterval(() => {}, 1000); setTimeout(() => process.exit(), 5000);';
  const worker = `
    import { spawn } from "node:child_process";
    process.once("message", () => {
      const nested = spawn(process.execPath, ["-e", ${JSON.stringify(grandchild)}], { stdio: "ignore" });
      process.send(nested.pid);
    });
    setTimeout(() => process.exit(), 5000);
  `;
  const source = `
    import { spawn } from "node:child_process";
    const mode = process.argv[2];
    const apiVersion = "monoatlas.run-ipc/v1";
    const supervisor = "monoatlas.supervisor/v1";
    let worker;
    process.send({ apiVersion, type: "HELLO", versions: [1] });
    process.on("message", frame => {
      if (frame.type === "START") {
        process.send({ apiVersion, runId: frame.runId, type: "READY", eligible: true });
        process.send({ apiVersion: supervisor, type: "REGISTER", pid: process.ppid });
      } else if (frame.type === "REGISTERED" && frame.pid === process.ppid) {
        if (frame.accepted) throw new Error("accepted unrelated process");
        worker = spawn(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(worker)}],
          { detached: true, stdio: ["ignore", "ignore", "ignore", "ipc"] });
        process.send({ apiVersion: supervisor, type: "REGISTER", pid: worker.pid });
      } else if (frame.type === "REGISTERED" && frame.accepted) {
        worker.once("message", nested => {
          process.stdout.write(JSON.stringify([worker.pid, nested]), () => {
            if (mode === "crash") process.exit(1);
          });
        });
        worker.send("dispatch");
      } else if (frame.type === "CANCEL" && mode === "cancel") {
        process.send({ apiVersion, runId: frame.runId, type: "CANCEL_ACK", accepted: true, reason: "CANCELLED" },
          () => process.exit());
      }
    });
  `;
  for (const mode of ["crash", "cancel", "shutdown"]) {
    const manager = await fixture(source, mode === "shutdown" ? 800 : 3000);
    const run = await manager.create([mode]);
    await until(() => run.stdout.bytes > 0);
    const pids = JSON.parse(run.stdout.tail.toString()) as number[];
    if (mode === "cancel") manager.cancel(run);
    if (mode === "shutdown") await manager.close();
    await run.settled;
    assert.equal(run.cleanup, "confirmed");
    assert.equal(run.events.channel, "interrupted");
    if (mode === "shutdown") {
      assert.equal(run.cancellation?.cause, "shutdown");
      assert.equal(run.cancellation?.forced, true);
    }
    for (const pid of pids) {
      const table = execFileSync("/bin/ps", ["-ax", "-o", "pid=,stat="], { encoding: "utf8" });
      assert.ok(!table.split("\n").some((line) => {
        const [candidate, status] = line.trim().split(/\s+/);
        return Number(candidate) === pid && !status.startsWith("Z");
      }), "worker or grandchild was still running after cleanup");
    }
  }
});

test("releases capacity and evicts request mappings only after settlement", async () => {
  const manager = await fixture('process.stdout.write("done")');
  const requestId = randomUUID();
  const first = await manager.create(["check"], undefined, requestId);
  const remaining = Array.from({ length: 8 }, () => manager.create(["check"]));
  assert.equal((await manager.create(["check"], undefined, requestId)).id, first.id);
  await assert.rejects(manager.create(["check"]), /queue is full/);
  const runs = await Promise.all(remaining);
  await Promise.all(runs.map((run) => run.settled));
  assert.equal(manager.get(first.id), undefined);
  assert.equal(manager.lookup(requestId), undefined);
  assert.equal(runs.every((run) => manager.get(run.id) === run), true);
});

test("keeps exactly 2 MiB of UTF-8 event JSON and evicts a whole row one byte above", () => {
  const id = randomUUID();
  const exact = new RunHistory(id);
  const larger = new RunHistory(id);
  exact.ready(true);
  larger.ready(true);
  let total = 0;
  // 1,600 rows of 1,310 or 1,311 bytes keep this boundary independent of the count cap.
  for (let seq = 2; seq <= 1601; seq += 1) {
    const target = seq <= 1153 ? 1311 : 1310;
    const bindingIds = Array<string>(64).fill("B1");
    const event: RunEvent = {
      apiVersion: "monoatlas.run-event/v1", type: "WORK_READY", seq, runId: id, eventId: "e" + seq,
      origin: "work", elapsedMs: seq, causeId: "e1", workId: "W" + seq, bindingIds,
    };
    let padding = target - Buffer.byteLength(JSON.stringify(event));
    for (let index = 0; index < bindingIds.length && padding > 0; index += 1) {
      bindingIds[index] += "0".repeat(Math.min(15, padding));
      padding -= Math.min(15, padding);
    }
    total += Buffer.byteLength(JSON.stringify(event));
    exact.accept(event);
    larger.accept(seq === 1601 ? { ...event, workId: "W16010" } : event);
  }
  assert.equal(total, 2 * 1024 * 1024);
  assert.equal(exact.page(0, 1).firstAvailable, 2);
  assert.equal(larger.page(0, 1).firstAvailable, 3);
});

test("an unavailable Windows tree utility falls back to the owned child and cannot certify descendants", async () => {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 4000)"], { stdio: "ignore" });
  const exit = new Promise<void>((done) => child.once("close", () => done()));
  const unavailable = spawn(join(tmpdir(), randomUUID(), "taskkill"), [], { stdio: "ignore" });
  const confirmed = await monitorWindowsTermination(child, unavailable, "SIGKILL");
  assert.equal(confirmed, false);
  await exit;
  assert.equal(child.killed, true);
});

test("hard output limits force closure but preserve an accepted final", async () => {
  const manager = await fixture(negotiatedCli);
  const run = await manager.create(["late"]);
  await until(() => run.events.channel === "complete");
  manager.cancel(run, "output-limit");
  await run.settled;
  assert.equal(run.state, "cancelled");
  assert.equal(run.events.summary().final?.kind, "committed");
  assert.equal(run.cancellation?.forced, true);
  assert.equal(run.cancellation?.acknowledgement, undefined);
});

test("releases idle IPC once when a CLI announces support but never sends READY", async () => {
  const manager = await fixture(`
    process.send({ apiVersion: "monoatlas.run-ipc/v1", type: "HELLO", versions: [1] });
    process.on("message", () => { process.stdout.write("started"); });
  `);
  const run = await manager.create(["check"]);
  await run.settled;
  assert.equal(run.state, "completed");
  assert.equal(run.stdout.tail.toString(), "started");
  assert.equal(run.events.channel, "unavailable");
});

test("unconfirmed cleanup quarantines dispatch and leaves the original request recoverable", async () => {
  const manager = await fixture(negotiatedCli);
  const requestId = randomUUID();
  const run = await manager.create(["cancel"], undefined, requestId);
  const waiting = await manager.create(["waiting"]);
  await until(() => run.events.channel === "streaming");
  assert.ok(run.supervisor);
  const cleanup = run.supervisor.close.bind(run.supervisor);
  run.supervisor.close = async () => { await cleanup(); return false; };
  manager.cancel(run);
  await Promise.all([run.settled, waiting.settled]);
  assert.equal(run.cleanup, "residual");
  assert.equal(waiting.child, undefined);
  assert.equal(waiting.state, "cancelled");
  assert.equal((await manager.create(["cancel"], undefined, requestId)).id, run.id);
  await assert.rejects(manager.create(["repo"]), /cleanup failed/);
});

test("late progress and loss after FINAL flag a status fault without altering the commit or cursor", async () => {
  const manager = await fixture(negotiatedCli);
  for (const type of ["SEND_LATE_EVENT", "SEND_LATE_LOSS"]) {
    const run = await manager.create(["late"]);
    await until(() => run.events.channel === "complete");
    const { final } = run.events.summary();
    const before = run.statusRevision;
    assert.equal(run.events.summary().protocolFault, undefined);
    run.child?.send({ type, runId: run.id });
    await until(() => Boolean(run.events.summary().protocolFault));
    assert.equal(run.statusRevision, before + 1);
    assert.equal(run.events.summary().final, final);
    assert.equal(run.events.channel, "complete");
    assert.equal(run.events.page(0, 100).highWatermark, 2);
    manager.cancel(run);
    await run.settled;
  }
});
