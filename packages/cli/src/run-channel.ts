import { parseRunIpc, type RunEvent, type RunFinal, type RunIpc } from "@monoatlas/analyzer/run-events";

import { apiVersion, createOutbox } from "#cli/run-outbox.js";

type Start = Extract<RunIpc, { type: "START" }>;

function negotiate(outbox: ReturnType<typeof createOutbox>) {
  return new Promise<Start | undefined>((resolve) => {
    const receive = (message: unknown) => {
      const parsed = parseRunIpc(message);
      finish(parsed.ok && parsed.value.type === "START" ? parsed.value : undefined);
    };
    const fallback = () => finish();
    const timer = setTimeout(fallback, 1000);
    function finish(start?: Start) {
      clearTimeout(timer);
      process.off("message", receive);
      process.off("disconnect", fallback);
      resolve(start);
    }
    process.on("message", receive);
    process.on("disconnect", fallback);
    outbox.enqueue({ apiVersion, type: "HELLO", versions: [1] });
  });
}

interface RunChannel {
  runId: string;
  ready(eligible: boolean): void;
  options(): {
    runId: string;
    signal: AbortSignal;
    budgetMs: number;
    onCommitStarted(): void;
    onRunEvent(event: RunEvent): void;
  };
  onRunFinal(final: RunFinal): void;
  close(): Promise<void>;
}

export async function connectRunChannel(): Promise<RunChannel | undefined> {
  const outbox = createOutbox();
  const start = await negotiate(outbox);
  if (!start) return undefined;
  const { runId } = start;
  const deadline = performance.now() + start.budgetMs;
  const controller = new AbortController();
  let committing = false;
  let flushDeadline = deadline;
  const onCommitStarted = () => {
    committing = true;
    flushDeadline = Math.min(flushDeadline, performance.now() + 2000);
  };
  const cancel = (message: unknown) => {
    const parsed = parseRunIpc(message);
    if (!parsed.ok || parsed.value.type !== "CANCEL" || parsed.value.runId !== runId) return;
    const reason = committing ? "COMMIT_STARTED" : controller.signal.aborted ? "ALREADY_CANCELLED" : "CANCELLED";
    const accepted = reason === "CANCELLED";
    outbox.enqueue({ apiVersion, type: "CANCEL_ACK", runId, accepted, reason });
    if (accepted) controller.abort();
  };
  const stop = () => { if (!committing) controller.abort(); };
  return {
    runId,
    ready(eligible: boolean) {
      if (eligible) {
        process.on("message", cancel);
        process.on("SIGINT", stop);
        process.on("SIGTERM", stop);
      }
      outbox.enqueue({ apiVersion, type: "READY", runId, eligible });
    },
    options() {
      return {
        runId, signal: controller.signal, budgetMs: Math.min(2147483647, Math.max(1, Math.floor(deadline - performance.now()))),
        onCommitStarted, onRunEvent: outbox.event,
      };
    },
    onRunFinal(final: RunFinal) {
      onCommitStarted();
      outbox.final(final);
    },
    async close() {
      if (committing) await new Promise<void>(resolve => setImmediate(() => setImmediate(resolve)));
      await outbox.flush(Math.min(2000, flushDeadline - performance.now()));
      process.off("message", cancel);
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    },
  };
}
