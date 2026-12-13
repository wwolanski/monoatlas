import { sendMessage } from "#cli/run-supervisor.js";
import type { SendMessage } from "#cli/run-supervisor.types.js";

import type { RunEvent, RunFinal, RunIpc } from "@monoatlas/analyzer/run-events";


export const apiVersion = "monoatlas.run-ipc/v1";
const frameLimit = 32 * 1024;
const pendingLimit = 2 * 1024 * 1024;

interface RunOutbox {
  enqueue(frame: RunIpc): boolean;
  event(this: void, event: RunEvent): void;
  final(final: RunFinal): void;
  flush(timeoutMs: number): Promise<void>;
}

export function createOutbox(send: SendMessage = sendMessage): RunOutbox {
  let pending = 0;
  let saturated = false;
  let expected = 1;
  let first = 0;
  let last = 0;
  let drain: (() => void) | undefined;
  const enqueue = (frame: RunIpc) => {
    const bytes = Buffer.byteLength(JSON.stringify(frame));
    const reserve = frame.type === "FINAL" ? 0 : frame.type === "EVENT" ? 2 * frameLimit : frameLimit;
    if (bytes > frameLimit || pending + bytes > pendingLimit - reserve) return false;
    pending += bytes;
    const writable = send(frame, () => {
      pending -= bytes;
      if (pending === 0) {
        saturated = false;
        drain?.();
      }
    });
    if (!writable && pending) saturated = true;
    return true;
  };
  const loss = (runId: string) => {
    if (!first) return true;
    if (!enqueue({ apiVersion, type: "LOSS", runId, first, last })) return false;
    first = 0;
    return true;
  };
  const advance = (next: number) => {
    if (next > expected) {
      first ||= expected;
      last = next - 1;
    }
    expected = next + 1;
  };
  return {
    enqueue,
    event(event: RunEvent) {
      const { runId, seq } = event;
      advance(seq);
      if (!saturated && loss(runId) && enqueue({ apiVersion, type: "EVENT", runId, event })) return;
      first ||= seq;
      last = seq;
    },
    final(final: RunFinal) {
      advance(final.seq + 1);
      loss(final.runId);
      enqueue({ apiVersion, type: "FINAL", runId: final.runId, final });
    },
    async flush(timeoutMs: number) {
      if (!pending || timeoutMs <= 0) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timeoutMs);
        drain = () => { clearTimeout(timer); resolve(); };
      });
    },
  };
}
