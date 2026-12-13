import { createRunSequence, type RunEvent, type RunFinal } from "@monoatlas/analyzer/run-events";

const MAX_EVENTS = 2000;
const MAX_BYTES = 2 * 1024 * 1024;

type Channel = "negotiating" | "streaming" | "unavailable" | "interrupted" | "complete";

export class RunHistory {
  readonly runId: string;
  private readonly sequence: ReturnType<typeof createRunSequence>;
  private readonly rows: { event: RunEvent; bytes: number }[] = [];
  private bytes = 0;
  private watermark = 0;
  private terminalEvent = false;
  private final?: RunFinal;
  private fault = false;
  private state: Channel = "negotiating";

  constructor(runId: string) {
    this.runId = runId;
    this.sequence = createRunSequence(runId, MAX_EVENTS);
  }

  get channel(): Channel {
    return this.state;
  }

  summary() {
    return { channel: this.state, final: this.final, ...(this.fault ? { protocolFault: true } : {}) };
  }

  ready(eligible: boolean): void {
    if (this.state === "negotiating") this.state = eligible ? "streaming" : "unavailable";
  }

  seal(): void {
    if (this.state === "negotiating") this.state = "unavailable";
    if (this.state === "streaming") this.state = "interrupted";
  }

  corrupt(): void {
    this.fault = true;
    if (!this.final) this.state = "interrupted";
  }

  accept(event: RunEvent): void {
    if (this.state !== "streaming" && this.state !== "complete") return;
    const serialized = JSON.stringify(event);
    if (event.seq <= this.watermark) {
      const row = this.rows.find((entry) => entry.event.seq === event.seq);
      if (!row || JSON.stringify(row.event) !== serialized) this.corrupt();
      return;
    }
    if (this.final || this.terminalEvent || event.runId !== this.runId || !this.sequence.accept(event)) {
      this.corrupt();
      return;
    }
    this.terminalEvent = event.type === "RUN_TERMINATED";
    this.watermark = event.seq;
    const bytes = Buffer.byteLength(serialized);
    this.rows.push({ event, bytes });
    this.bytes += bytes;
    while (this.rows.length > MAX_EVENTS || this.bytes > MAX_BYTES) {
      const removed = this.rows.shift();
      if (removed) this.bytes -= removed.bytes;
    }
  }

  // Missing ranges are exactly the complement of the retained suffix up to the
  // watermark. This also bounds storage when only loss notifications arrive.
  lose(first: number, last: number): void {
    if (this.final) {
      this.corrupt();
      return;
    }
    if (this.state !== "streaming") return;
    if (this.terminalEvent || this.rows.some(({ event }) => event.seq >= first && event.seq <= last)) {
      this.corrupt();
      return;
    }
    this.watermark = Math.max(this.watermark, last);
  }

  finish(final: RunFinal): void {
    if (this.final) {
      if (JSON.stringify(this.final) !== JSON.stringify(final)) this.corrupt();
      return;
    }
    if (this.state !== "streaming") return;
    if (final.runId !== this.runId || final.seq < this.watermark || !this.sequence.finish(final)) {
      this.corrupt();
      return;
    }
    this.watermark = final.seq;
    this.final = final;
    this.state = "complete";
  }

  page(after: number, limit: number) {
    if (!Number.isSafeInteger(after) || after < 0 || after > this.watermark
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new RangeError("Invalid event cursor or limit.");
    const start = this.rows.findIndex(({ event }) => event.seq > after);
    const before = start < 0 ? this.watermark : this.rows[start].event.seq - 1;
    const gap = before > after ? { from: after + 1, to: before } : null;
    let nextAfter = before;
    const events: RunEvent[] = [];
    for (let index = start; index >= 0 && index < this.rows.length && events.length < limit; index += 1) {
      const { event } = this.rows[index];
      if (event.seq !== nextAfter + 1) break;
      events.push(event);
      nextAfter = event.seq;
    }
    return {
      apiVersion: "monoatlas.run-events-page/v1",
      runId: this.runId,
      firstAvailable: this.rows[0]?.event.seq ?? null,
      highWatermark: this.watermark,
      nextAfter,
      gap,
      events,
      terminal: this.state !== "negotiating" && this.state !== "streaming",
      ...(this.state === "unavailable" ? { reason: "unsupported" } : {}),
    };
  }
}
