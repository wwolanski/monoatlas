import { createRunSequence, parseRunEvent, type RunEvent } from "@monoatlas/analyzer/run-events";

import type { OperationHistory } from "@web/features/operations/application/use-cases/operations-runner.types.js";
import { check, count, record } from "@web/features/operations/infrastructure/api/run-response.js";


const encoder = new TextEncoder();
const maxBytes = 2 * 1024 * 1024;

type Gap = { from: number; to: number };

function appendGap(gaps: Gap[], gap: Gap): void {
  const prior = gaps.at(-1);
  if (prior && prior.to + 1 === gap.from) gaps[gaps.length - 1] = { from: prior.from, to: gap.to };
  else gaps.push(gap);
}

/** One consumer owns its cursor and rows. A failed page never advances either. */
export class RunHistory {
  private rows: { event: RunEvent; bytes: number }[] = [];
  private gaps: Gap[] = [];
  private bytes = 0;
  private watermark = 0;
  private sealed = false;
  after = 0;

  constructor(private readonly id: string) {}

  get caughtUp(): boolean { return this.after === this.watermark; }

  accept(page: Record<string, unknown>, after: number): OperationHistory {
    const { apiVersion, runId, firstAvailable, highWatermark, nextAfter, gap, events, terminal, reason } = page;
    check(apiVersion === "monoatlas.run-events-page/v1" && runId === this.id && after === this.after);
    check(count(highWatermark) && highWatermark >= this.watermark && typeof terminal === "boolean");
    check(!this.sealed || (terminal && highWatermark === this.watermark));
    check(firstAvailable === null || (count(firstAvailable) && firstAvailable > 0 && firstAvailable <= highWatermark));
    check(Array.isArray(events) && events.length <= 100);
    check(reason === undefined || (reason === "unsupported" && terminal && highWatermark === 0));
    let cursor = after;
    const gaps = [...this.gaps];
    if (gap !== null) {
      const { from, to } = record(gap);
      check(from === cursor + 1 && count(to) && to >= from && to <= highWatermark);
      appendGap(gaps, { from, to });
      cursor = to;
    }
    if (firstAvailable !== null && firstAvailable > after) check(cursor + 1 === firstAvailable && events.length > 0);
    if (events.length === 0) check(cursor === highWatermark);
    const rows = [...this.rows];
    // Rebuild sequence state only from the bounded suffix so evidence and work maps
    // cannot outlive retained events. A page is applied atomically.
    const sequence = createRunSequence(this.id);
    for (const row of rows) check(sequence.accept(row.event));
    let bytes = this.bytes;
    for (const raw of events) {
      const parsed = parseRunEvent(raw);
      check(parsed.ok);
      const event = parsed.value;
      cursor++;
      check(firstAvailable !== null && event.seq >= firstAvailable && event.runId === this.id && event.seq === cursor);
      check(sequence.accept(event));
      const size = encoder.encode(JSON.stringify(event)).length;
      check(size <= 32 * 1024);
      rows.push({ event, bytes: size });
      bytes += size;
    }
    check(nextAfter === cursor && cursor <= highWatermark && (cursor > after || cursor === highWatermark));
    if (rows.at(-1)?.event.type === "RUN_TERMINATED") check(cursor === highWatermark && rows.at(-1)?.event.seq === cursor);
    let removed = 0;
    while (rows.length - removed > 2000 || bytes > maxBytes) bytes -= rows[removed++].bytes;
    if (removed) {
      rows.splice(0, removed);
      const prefix = rows[0].event.seq - 1;
      gaps.splice(0, gaps.filter(item => item.to <= prefix).length, { from: 1, to: prefix });
    }
    this.rows = rows;
    this.gaps = gaps;
    this.bytes = bytes;
    this.after = cursor;
    this.watermark = highWatermark;
    this.sealed = terminal;
    return { events: rows.map(row => row.event), gaps, eventsDrained: terminal && this.caughtUp };
  }
}
