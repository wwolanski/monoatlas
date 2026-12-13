import { describe, expect, it } from "vitest";

import { parseArguments } from "#cli/arguments.js";
import { apiVersion, createOutbox } from "#cli/run-outbox.js";
import { progressEligible } from "#cli/run-process.js";
import { createSupervisor } from "#cli/run-supervisor.js";

import type { RunEvent } from "@monoatlas/analyzer/run-events";

const runId = "e6888471-5613-4f3d-af03-d986ca511da0";

describe("process observation", () => {
  it("uses the parsed invocation and excludes writes, compound runs and help", () => {
    for (const command of ["check", "repo", "lint", "dead-code", "typecheck"]) {
      expect(progressEligible(parseArguments([command, "--format", "json"]))).toBe(true);
    }
    for (const argv of [["lint", "--fix"], ["lint", "--", "--fix"], ["check", "lint"],
      ["seed"], ["watch", "--check"], ["tests"], ["check", "--help"], ["apply"]]) {
      expect(progressEligible(parseArguments(argv)), argv.join(" ")).toBe(false);
    }
  });

  it("merges dropped progress under pressure and preserves the terminal projection", async () => {
    const sent: object[] = [];
    const release: Array<() => void> = [];
    const outbox = createOutbox((frame, done) => {
      sent.push(frame);
      release.push(() => done(null));
      return false;
    });
    const first: RunEvent = { apiVersion: "monoatlas.run-event/v1", type: "RUN_OPENED", command: "repo",
      runId, seq: 1, elapsedMs: 0, eventId: "e1", origin: "root" };
    outbox.event(first);
    for (let seq = 2; seq <= 8; seq++) outbox.event({ ...first, seq, eventId: "e" + seq });
    outbox.final({ apiVersion: "monoatlas.run-final/v1", kind: "committed", runId, seq: 8, ok: true,
      reportVersion: "monoatlas.analysis/v2", outcome: "completed", command: "repo", status: "observed",
      diagnostics: { error: 0, warning: 0, info: 0 }, analysisErrors: 0, unknown: 0, selectedOwners: 1,
      omittedOwners: 0, coverageGaps: 0, freshness: "current", evidenceFingerprint: null, limitations: [] });
    expect(sent).toMatchObject([{ type: "EVENT", event: first }, { type: "LOSS", first: 2, last: 8 },
      { type: "FINAL", final: { seq: 8 } }]);
    const flushed = outbox.flush(100);
    release.forEach((done) => done());
    await flushed;
  });

  it("counts UTF-8 bytes for the complete IPC envelope and reserves terminal space", () => {
    const sent: object[] = [];
    const outbox = createOutbox(frame => { sent.push(frame); return true; });
    const event: RunEvent = { apiVersion: "monoatlas.run-event/v1", type: "RUN_OPENED", command: "",
      runId, seq: 1, elapsedMs: 0, eventId: "e1", origin: "root" };
    const envelope = { apiVersion, type: "EVENT", runId, event } as const;
    const room = 32768 - Buffer.byteLength(JSON.stringify(envelope));
    event.command = "é".repeat(Math.floor(room / 2)) + "a".repeat(room % 2);
    expect(outbox.enqueue({ ...envelope, event: { ...event, command: event.command + "a" } })).toBe(false);
    for (let index = 0; index < 62; index++) expect(outbox.enqueue(envelope)).toBe(true);
    expect(outbox.enqueue(envelope)).toBe(false);
    expect(outbox.enqueue({ apiVersion, type: "LOSS", runId, first: 63, last: 64 })).toBe(true);
    expect(outbox.enqueue({ apiVersion, type: "FINAL", runId, final: { apiVersion: "monoatlas.run-final/v1",
      kind: "not-started", runId, reason: "NOT_STARTED", seq: 0 } })).toBe(true);
    expect(sent).toHaveLength(64);
  });

  it("requires a supervisor receipt even after the registration was sent successfully", async () => {
    const requests: object[] = [];
    const supervisor = createSupervisor((frame, done) => { requests.push(frame); done(null); return true; });
    const pending = supervisor.register(42);
    supervisor.retire(42);
    supervisor.close();
    await expect(pending).rejects.toThrow("registration failed");
    expect(requests).toMatchObject([{ type: "REGISTER", pid: 42 }]);
  });
});
