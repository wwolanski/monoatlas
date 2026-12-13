import { describe, expect, it } from "vitest";

import { RunHistory } from "@web/features/operations/infrastructure/api/run-history.js";

const runId = "07bef01b-3540-4b37-8358-b46547f644dd";

function event(seq: number, references: string[]) {
  return {
    apiVersion: "monoatlas.run-event/v1", runId, eventId: `e${seq}`, seq, elapsedMs: seq,
    origin: "work", type: "WORK_READY", workId: `W${seq}`, causeId: "e1", bindingIds: references,
  };
}

function append(history: RunHistory, length: number, references = ["B1"]) {
  const after = history.after;
  const events = Array.from({ length }, (_, index) => event(after + index + 1, references));
  return history.accept({
    apiVersion: "monoatlas.run-events-page/v1", runId, firstAvailable: 2, events,
    nextAfter: after + length, highWatermark: after + length, terminal: false, gap: null,
  }, after);
}

function historyWithMissingOpening() {
  const history = new RunHistory(runId);
  history.accept({
    apiVersion: "monoatlas.run-events-page/v1", runId, firstAvailable: null, events: [],
    nextAfter: 1, highWatermark: 1, terminal: false, gap: { from: 1, to: 1 },
  }, 0);
  return history;
}

describe("Run history retention", () => {
  it("retains 2,000 events, then merges the evicted prefix with the preceding gap", () => {
    const history = historyWithMissingOpening();
    for (let page = 1; page < 20; page++) append(history, 100);
    const full = append(history, 100);
    expect(full.events).toHaveLength(2000);
    expect(full.gaps).toEqual([{ from: 1, to: 1 }]);
    const overflow = append(history, 1);
    expect(overflow.events).toHaveLength(2000);
    expect(overflow.events[0].seq).toBe(3);
    expect(overflow.gaps).toEqual([{ from: 1, to: 2 }]);
    expect(full.gaps).toEqual([{ from: 1, to: 1 }]);
  });

  it("bounds serialized event bytes independently of count", () => {
    const history = historyWithMissingOpening();
    const references = Array.from({ length: 64 }, (_, n) => `B${1000000000000 + n}`);
    for (let page = 1; page < 20; page++) append(history, 100, references);
    const { events, gaps } = append(history, 100, references);
    const encoder = new TextEncoder();
    const bytes = events.reduce((n, item) => n + encoder.encode(JSON.stringify(item)).length, 0);
    expect(bytes).toBeLessThanOrEqual(2 * 1024 * 1024);
    expect(bytes + encoder.encode(JSON.stringify(event(events[0].seq - 1, references))).length).toBeGreaterThan(2 * 1024 * 1024);
    expect(gaps).toEqual([{ from: 1, to: events[0].seq - 1 }]);
  });
});
