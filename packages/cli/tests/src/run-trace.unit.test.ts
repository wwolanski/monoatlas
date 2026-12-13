import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseRunFinal, parseRunTrace } from "@monoatlas/analyzer/run-events";
import { afterEach, describe, it, vi } from "vitest";

import type { RunEvent, RunFinal } from "@monoatlas/analyzer/run-events";

const scratchDirectories: string[] = [];
const priorStateHome = process.env.XDG_STATE_HOME;
afterEach(() => {
  for (const directory of scratchDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
  if (priorStateHome === undefined) delete process.env.XDG_STATE_HOME;
  else process.env.XDG_STATE_HOME = priorStateHome;
});

describe("private run trace writer", () => {
  it("stores sanitized events and deletes only closed traces", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "monoatlas-trace-"));
    scratchDirectories.push(scratch);
    const state = join(scratch, "state");
    const root = join(scratch, "checkout");
    mkdirSync(root);
    process.env.XDG_STATE_HOME = state;
    const { openRunTrace, deleteClosedRunTrace } = await import("../../src/run-trace.js");
    const writer = openRunTrace(root);
    assert.ok(writer);
    const event: RunEvent & { secretCanary: string } = {
      apiVersion: "monoatlas.run-event/v1", runId: writer.runId, seq: 1, eventId: "e1",
      elapsedMs: 0, origin: "root", type: "RUN_OPENED", command: "check", secretCanary: "/private/canary",
    };
    writer.onRunEvent(event);
    writer.onRunEvent({ ...event, seq: 3, eventId: "e3", causeId: "e1", elapsedMs: 1,
      type: "WORK_READY", origin: "work", workId: "W2", bindingIds: ["B1"] });
    writer.onRunEvent({ ...event, seq: 4, eventId: "e4", causeId: "e3", elapsedMs: 1,
      type: "ATTEMPT_STARTED", origin: "work", workId: "W2", attempt: 1, lease: "L1", remainingMs: 2, reason: "STARTED" });
    writer.onRunEvent({ ...event, seq: 5, eventId: "e5", causeId: "e4", elapsedMs: 1,
      type: "CLEANUP_CONFIRMED", origin: "work", workId: "W2", attempt: 1, lease: "L1", resourceClass: "worker" });
    writer.onRunEvent({ ...event, seq: 6, eventId: "e6", causeId: "e5", elapsedMs: 1,
      type: "RUN_TERMINATED", outcome: "completed", reason: "COMPLETED" });
    const final: RunFinal = { apiVersion: "monoatlas.run-final/v1", runId: writer.runId, seq: 6,
      kind: "committed", outcome: "completed", command: "check", reportVersion: "monoatlas.analysis/v2",
      status: "observed", ok: true, diagnostics: { error: 0, warning: 2, info: 0 }, analysisErrors: 0,
      unknown: 0, selectedOwners: null, omittedOwners: null, coverageGaps: null, freshness: "current",
      evidenceFingerprint: null, limitations: [] };
    assert.equal(parseRunFinal(final).ok, true);
    writer.onRunFinal(final);
    const directory = join(state, "monoatlas", "run-traces");
    const file = join(directory, `${writer.runId}.jsonl`);
    const contents = readFileSync(file, "utf8");
    const trace = parseRunTrace(contents);
    assert.ok(trace.ok);
    assert.deepEqual(trace.value.events.map(row => row.seq), [1, 3, 4, 5, 6]);
    assert.deepEqual(trace.value.gaps, [{ from: 2, to: 2 }]);
    assert.deepEqual(trace.value.events[1].bindingIds, ["B1"]);
    assert.equal(trace.value.events[3].lease, "L1");
    assert.deepEqual(trace.value.final, final);
    assert.equal(contents.includes("secretCanary"), false);
    assert.equal(contents.includes("/private/canary"), false);
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(deleteClosedRunTrace("../escape", root), false);
    assert.equal(deleteClosedRunTrace(writer.runId, root), true);
    assert.deepEqual(readdirSync(directory), []);
  });

  it("closes safely on write denial and retains only previously written rows", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "monoatlas-full-"));
    scratchDirectories.push(scratch);
    const root = join(scratch, "checkout");
    mkdirSync(root);
    process.env.XDG_STATE_HOME = join(scratch, "state");
    const { openRunTrace } = await import("../../src/run-trace.js");
    const writer = openRunTrace(root);
    assert.ok(writer);
    const runId = writer.runId;
    writer.onRunEvent({ apiVersion: "monoatlas.run-event/v1", runId, type: "RUN_OPENED", command: "repo",
      seq: 1, elapsedMs: 0, origin: "root", eventId: "e1" });
    const write = vi.spyOn(fs, "writeSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("storage exhausted"), { code: "ENOSPC" });
    });
    try {
      writer.onRunEvent({ apiVersion: "monoatlas.run-event/v1", runId, type: "RUN_TERMINATED",
        outcome: "completed", reason: "COMPLETED", seq: 2, elapsedMs: 1, origin: "root", eventId: "e2", causeId: "e1" });
    } finally { write.mockRestore(); }
    writer.close();
    const file = join(process.env.XDG_STATE_HOME, "monoatlas", "run-traces", runId + ".jsonl");
    const parsed = parseRunTrace(readFileSync(file));
    assert.ok(parsed.ok);
    assert.equal(parsed.value.events.length, 1);
    assert.equal(parsed.value.truncated, true);
  });

  it("leaves active files alone while rotating and purging closed traces", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "monoatlas-rotate-"));
    scratchDirectories.push(scratch);
    const root = join(scratch, "checkout");
    mkdirSync(root);
    process.env.XDG_STATE_HOME = join(scratch, "state");
    const { openRunTrace, purgeClosedRunTraces } = await import("../../src/run-trace.js");
    const active = openRunTrace(root);
    assert.ok(active);
    for (let i = 0; i < 12; i++) {
      const writer = openRunTrace(root);
      assert.ok(writer);
      writer.close();
    }
    assert.equal(purgeClosedRunTraces(root), 10);
    active.close();
    assert.equal(purgeClosedRunTraces(root), 1);
    if (process.platform !== "win32") {
      process.env.XDG_STATE_HOME = join(scratch, "alias");
      symlinkSync(join(scratch, "state"), process.env.XDG_STATE_HOME);
      assert.equal(openRunTrace(root), undefined);
    }
  });

  it("declines a destination inside the analyzed checkout", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "monoatlas-trace-root-"));
    scratchDirectories.push(scratch);
    process.env.XDG_STATE_HOME = join(scratch, "state");
    const { openRunTrace } = await import("../../src/run-trace.js");
    assert.equal(openRunTrace(scratch), undefined);
  });
});
