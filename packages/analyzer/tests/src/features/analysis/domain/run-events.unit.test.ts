import { describe, expect, it } from "vitest";

import { createRunEmitter } from "#src/features/analysis/composition/run-emitter.js";
import type { RunEvent, RunFinal } from "#src/features/analysis/domain/run-types.types.js";
import {
  createRunSequence, filterRunEvents, parseRunEvent, parseRunFinal, parseRunIpc,
  parseRunTrace, runEventSchema, runReasons
} from "#src/public/run-events.js";

const runId = "b5a56ed4-1306-45f0-98ac-a9f704d3670d";
const open: RunEvent = { apiVersion: "monoatlas.run-event/v1", runId, eventId: "e1", seq: 1, elapsedMs: 0,
  origin: "root", type: "RUN_OPENED", command: "check" };
const event = (seq: number, data: object) => ({ ...open, seq, elapsedMs: seq, eventId: "e" + seq, causeId: "e1", ...data });
const end = event(2, { type: "RUN_TERMINATED", outcome: "completed", reason: "COMPLETED" });
const final = { apiVersion: "monoatlas.run-final/v1", runId, seq: 2, kind: "committed", outcome: "completed",
  command: "check", reportVersion: "monoatlas.analysis/v2", status: "observed", ok: true,
  diagnostics: { error: 0, warning: 2, info: 0 }, analysisErrors: 0, unknown: 0, selectedOwners: null,
  omittedOwners: null, coverageGaps: null, freshness: "current", evidenceFingerprint: null, limitations: [] };
const ipc = { apiVersion: "monoatlas.run-ipc/v1", runId };
const lines = (...items: unknown[]) => items.map(item => JSON.stringify(item) + "\n").join("");
function decoded(raw: unknown) {
  const result = parseRunEvent(raw);
  if (!result.ok) throw new Error("Invalid test event");
  return result.value;
}
const work = { origin: "work", workId: "W1", bindingIds: ["B1"] };
const evidence = { bindingIds: ["B1"], evidenceIds: ["E1"], applicationId: "A1", scope: "paths",
  freshness: "current", gaps: [], reason: "SUCCESS" };

describe("run protocol", () => {
  it("allows only bounded projected values in nested IPC", () => {
    const frame = { ...ipc, type: "FINAL", final: { ...final, diagnostics: { ...final.diagnostics, message: "/canary" } } };
    expect(parseRunIpc(frame)).toEqual({ ok: true, value: { ...ipc, type: "FINAL", final } });
    expect(frame.final.diagnostics.message).toBe("/canary");
    const size = new TextEncoder().encode(JSON.stringify({ ...frame, extra: "" })).length;
    const extra = "a".repeat(32768 - size);
    expect(parseRunIpc({ ...frame, extra }).ok).toBe(true);
    expect(parseRunIpc({ ...frame, extra: extra + "ą" }).ok).toBe(false);
    expect(parseRunIpc({ ...frame, extra: [[[[[[[[[[[]]]]]]]]]]] }).ok).toBe(false);
    expect(parseRunIpc({ ...frame, runId: crypto.randomUUID() }).ok).toBe(false);
    expect(parseRunIpc({ ...ipc, type: "LOSS", first: 3, last: 2 }).ok).toBe(false);
    expect(parseRunIpc({ ...ipc, type: "START", version: 2, budgetMs: 100 }).ok).toBe(false);
    expect(parseRunIpc({ ...ipc, type: "EVENT", event: open }).ok).toBe(true);
  });

  it("validates every family and rejects missing required fields", () => {
    const binding = { bindingIds: ["B1"], applicationId: "A1", rule: "ROLE-001", owner: "O1",
      executor: "X1", targetSlice: "paths", originIds: ["D1"], control: "enabled", reason: "SELECTED" };
    const attempt = { ...work, attempt: 1, reason: "SUCCESS" };
    const digest = "d".repeat(64);
    const variants = [open, end,
      { type: "PLAN_READY", planDigest: digest, toolchainDigest: null, workCount: 1, bindingCount: 1,
        budgets: { concurrency: 1, memoryBudgetMb: 512, workerMemoryMb: 256, timeoutMs: 2000 } },
      { type: "BINDING_SELECTED", ...binding, workId: "W1" },
      { type: "BINDING_SKIPPED", ...binding, reason: "DISABLED" },
      { type: "WORK_READY", ...work }, { type: "CACHE_HIT", ...work, producerDigest: digest },
      { type: "CACHE_MISS", ...work }, { type: "WORK_SETTLED", ...work, disposition: "completed" },
      { type: "ATTEMPT_STARTED", ...attempt, lease: "L1", remainingMs: 100 },
      { type: "REPLY_ACCEPTED", ...attempt }, { type: "REPLY_IGNORED", ...attempt, reason: "LATE_REPLY" },
      { type: "DEADLINE_REACHED", ...attempt, reason: "PROVIDER_TIMEOUT" },
      { type: "RETRY_SCHEDULED", ...attempt, delayMs: 45 },
      { type: "CANCEL_REQUESTED", initiator: "signal", reason: "CANCELLED" },
      { type: "CANCEL_ACCEPTED", reason: "CANCELLED" }, { type: "CANCEL_REJECTED", reason: "COMMIT_STARTED" },
      ...["CLEANUP_CONFIRMED", "CLEANUP_FAILED"].map(type => ({ type, ...attempt, resourceClass: "worker", lease: "L1" })),
      { type: "EVIDENCE_COMMITTED", ...evidence }, { type: "ASSESSMENT_RECORDED", ...evidence, verdict: "passed" }];
    expect(variants).toHaveLength(runEventSchema.oneOf.length);
    for (const data of variants) {
      const row = "apiVersion" in data ? data : event(2, data);
      expect(parseRunEvent(row).ok, data.type).toBe(true);
      const shape = runEventSchema.oneOf.find(item => (item.properties.type as { const: string }).const === data.type);
      if (!shape) throw new Error(data.type);
      for (const key of shape.required) {
        const broken: Record<string, unknown> = { ...row };
        delete broken[key];
        expect(parseRunEvent(broken).ok, data.type + "." + key).toBe(false);
      }
    }
  });

  it("classifies reasons and permits retries only for declared transient work", () => {
    const shape = runEventSchema.oneOf.find(item => (item.properties.type as { const: string }).const === "WORK_SETTLED");
    const allowed = (shape?.properties.reason as { enum: string[] }).enum;
    expect(Object.keys(runReasons)).toEqual(allowed);
    for (const code of allowed) {
      expect(runReasons[code].action.length).toBeGreaterThan(0);
      expect(runReasons[code].coverage).toMatch(/^(unchanged|gap|excluded|violation|covered)$/);
      expect(runReasons[code].retry !== "never").toBe(["COLD_FALLBACK", "TRANSIENT_FAILURE"].includes(code));
    }
  });

  it("distinguishes known gaps from impossible history", () => {
    const gap = { ...ipc, type: "LOSS", first: 2, last: 3 };
    const tail = event(4, { ...work, type: "WORK_READY", causeId: "e3" });
    const parsed = parseRunTrace(lines(open, gap, tail) + '{"broken":');
    if (!parsed.ok) throw new Error("Missing historical rows");
    expect(parsed.value.gaps).toEqual([{ from: 2, to: 3 }]);
    expect(parsed.value.truncated).toBe(true);
    expect(filterRunEvents(parsed.value.events, { workId: "W1" })).toHaveLength(1);
    expect(parseRunTrace(lines(open, tail, end)).ok).toBe(false);
    expect(parseRunTrace(lines(open, end, tail)).ok).toBe(false);
    expect(parseRunTrace(lines(open, { ...tail, causeId: "e4" })).ok).toBe(false);
    expect(parseRunTrace(lines(open, tail, event(5, { ...end, elapsedMs: 1 }))).ok).toBe(false);
    expect(parseRunTrace(new Uint8Array([0xff])).ok).toBe(false);
    expect(parseRunTrace(lines(open, end, final, final)).ok).toBe(true);
    expect(parseRunTrace(lines(open, end, final, { ...final, unknown: 4 })).ok).toBe(false);
    expect(parseRunFinal({ ...final, analysisErrors: 1 }).ok).toBe(false);
    expect(parseRunFinal({ ...final, seq: 0 }).ok).toBe(false);
  });

  it("correlates attempts and application evidence before filtering", () => {
    const sequence = createRunSequence(runId);
    expect(sequence.accept(open)).toBe(true);
    expect(sequence.accept(decoded(event(2, { ...work, type: "ATTEMPT_STARTED", attempt: 2, lease: "L1", remainingMs: 1, reason: "STARTED" })))).toBe(false);
    const commit = event(2, { type: "EVIDENCE_COMMITTED", ...evidence });
    const verdict = event(3, { type: "ASSESSMENT_RECORDED", ...evidence, verdict: "passed" });
    expect(parseRunTrace(lines(open, commit, verdict)).ok).toBe(true);
    expect(parseRunTrace(lines(open, commit, { ...verdict, applicationId: "A2" })).ok).toBe(false);
    expect(parseRunEvent({ ...verdict, freshness: "stale" }).ok).toBe(false);
    expect(parseRunTrace(lines(open, { ...commit, freshness: "stale" }, verdict)).ok).toBe(false);
    expect(parseRunTrace(lines(open, commit, { ...verdict, bindingIds: ["B2"] })).ok).toBe(false);
    expect(parseRunTrace(lines(open, commit, { ...verdict, applicationId: "A2", seq: 4, eventId: "e4" })).ok).toBe(false);
  });

  it("allows missing evidence only for explicit gaps or absent verdicts", () => {
    const row = event(2, { type: "ASSESSMENT_RECORDED", ...evidence, evidenceIds: [],
      reason: "MISSING_EVIDENCE", verdict: "inconclusive", gaps: ["MISSING_EVIDENCE"] });
    expect(parseRunEvent(row).ok).toBe(true);
    expect(parseRunEvent({ ...row, verdict: "violated" }).ok).toBe(false);
    expect(parseRunEvent({ ...row, verdict: "passed", gaps: [] }).ok).toBe(false);
    expect(parseRunEvent({ ...row, reason: "PRIVATE_CANARY" }).ok).toBe(false);
    expect(parseRunEvent({ ...row, gaps: ["<script>"] }).ok).toBe(false);
  });

  it("distinguishes no start, missing terminal, changed identity and pressure", () => {
    const skipped = { apiVersion: final.apiVersion, kind: "not-started", seq: 0, reason: "PREFLIGHT_SKIPPED", runId };
    expect(parseRunTrace(lines(skipped))).toMatchObject({ ok: true, value: { events: [], gaps: [], final: skipped } });
    expect(parseRunTrace(lines(open, skipped)).ok).toBe(false);
    expect(parseRunTrace(lines(open, final))).toMatchObject({ ok: true, value: { gaps: [{ from: 2, to: 2 }] } });
    expect(parseRunTrace(lines(open, end, { ...final, command: "repo" })).ok).toBe(false);
    expect(parseRunTrace(lines(open, end, { ...final, evidenceFingerprint: "a".repeat(64) })).ok).toBe(false);
    expect(parseRunTrace(lines(open, end, { ...final, reportVersion: "monoatlas.analysis/v3" })).ok).toBe(false);
    expect(parseRunTrace(new Uint8Array(10 * 1024 * 1024 + 1)).ok).toBe(false);
    const sequence = createRunSequence(runId, 1);
    expect(sequence.accept(open)).toBe(true);
    for (const seq of [2, 3]) {
      expect(sequence.accept(decoded(event(seq, { type: "EVIDENCE_COMMITTED", ...evidence, evidenceIds: ["E" + seq] })))).toBe(true);
    }
    expect(sequence.accept(decoded(event(4, { type: "ASSESSMENT_RECORDED", ...evidence, evidenceIds: ["E2"], verdict: "passed" })))).toBe(true);
  });

  it("isolates observer errors and recursive dispatch, clips references and seals once", async () => {
    const rows: (RunEvent | RunFinal)[] = [];
    const emitter = createRunEmitter({ runId, onRunEvent(value) {
      rows.push(value);
      emitter.emit({ type: "CANCEL_REQUESTED", initiator: "signal", reason: "CANCELLED" });
      return Promise.reject(new Error("canary"));
    }, onRunFinal: value => rows.push(value) });
    emitter.emit({ type: "RUN_OPENED", command: "check" });
    emitter.emit({ type: "WORK_READY", workId: "/canary", bindingIds: Array(90).fill("/canary") });
    await emitter.finish({ apiVersion: "monoatlas.analysis/v2", root: ".", format: "json", diagnostics: [],
      execution: { apiVersion: "monoatlas.execution/v2", records: [] }, coverage: null, command: "check", status: "observed", ok: true,
      summary: { problems: 2, errors: 0, warnings: 2, info: 0 }, errors: [], unknown: [], limitations: [], freshness: { status: "current", fingerprint: null } },
    "completed", "COMPLETED");
    emitter.emit({ type: "RUN_TERMINATED" });
    expect(rows.map(item => item.seq)).toEqual([1, 2, 3, 3]);
    if (!("eventId" in rows[1])) throw new Error("Missing work event");
    expect(Object.isFrozen(rows[1].bindingIds)).toBe(true);
    expect(rows[1].referencesOmitted).toBe(26);
    expect(lines(...rows)).not.toContain("canary");
    expect(parseRunTrace(lines(...rows)).ok).toBe(true);
  });
});
