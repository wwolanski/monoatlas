import { createActor, fromPromise, setup, toPromise } from "xstate";

type Phase = "loading" | "planning" | "executing" | "draining" | "finalizing";
type Outcome = "completed" | "failed" | "cancelled";
type Failure = "INVALID_CONFIGURATION" | "PLANNING_FAILED" | "EXECUTION_FAILED" | "CLEANUP_FAILED" | "COMMIT_FAILED";

type Terminal = { failures: readonly unknown[] } & (
  | { outcome: "completed"; reason: "COMPLETED" }
  | { outcome: "cancelled"; reason: "CANCELLED" }
  | { outcome: "failed"; reason: Failure }
);

export interface RunLifecycle {
  load(): Promise<boolean>;
  plan(): Promise<boolean>;
  execute(): Promise<void>;
  commit(cancelled: boolean, failures: readonly unknown[]): Promise<void>;
  abort(): void;
  cancelObservation(accepted: boolean, deadline: boolean): void;
  now(): number;
  deadlineMs?: number;
  signal?: AbortSignal;
  transition?(state: Phase | Outcome): void;
}

/**
 * Each invocation has its own effect handles. Stopping an invoked promise
 * detaches its reply, so draining independently joins the outstanding effect.
 */
function createRunMachine(ports: RunLifecycle) {
  let pending: Promise<unknown> = Promise.resolve();
  let cancellation = false;
  const failures: unknown[] = [];
  let reason: Failure | undefined;
  const fail = (code: Failure, error?: unknown) => {
    reason = code;
    if (error !== undefined) failures.push(error);
  };
  const expired = () => ports.deadlineMs !== undefined && ports.now() >= ports.deadlineMs;
  const begin = <T>(effect: () => Promise<T>) => {
    const operation = Promise.resolve().then(() => {
      if (ports.signal?.aborted || expired()) throw new Error("Run interrupted before effect admission.");
      return effect();
    });
    pending = operation;
    return operation;
  };
  const remaining = (limit: number) => Math.max(0, Math.min(limit, (ports.deadlineMs ?? Infinity) - ports.now()));
  const cancel = () => {
    cancellation = true;
    ports.cancelObservation(true, expired());
  };
  const interrupted = () => Boolean(ports.signal?.aborted || expired());
  const onCancel = { CANCEL: { target: "draining", actions: cancel } };
  const interruptedTransition = { guard: interrupted, target: "draining", actions: cancel };
  const machine = setup({
    types: { events: {} as { type: "CANCEL" } },
    actors: {
      load: fromPromise(() => begin(() => ports.load())),
      plan: fromPromise(() => begin(() => ports.plan())),
      execute: fromPromise(() => begin(() => ports.execute())),
      drain: fromPromise(async () => {
        try { await pending; }
        catch (error) {
          if (cancellation && error instanceof Error && error.name === "CleanupError") throw error;
          if (!failures.includes(error)) failures.push(error);
        }
      }),
      commit: fromPromise(() => ports.commit(cancellation, failures)),
    },
    delays: { cleanupLimit: () => remaining(6000), commitLimit: () => remaining(2000) },
  }).createMachine({
    id: "analysis",
    initial: "loading",
    states: {
      loading: {
        on: onCancel,
        invoke: { src: "load", onDone: [interruptedTransition,
          { guard: ({ event }) => event.output, target: "planning" },
          { target: "finalizing", actions: () => fail("INVALID_CONFIGURATION") }],
        onError: [interruptedTransition, { target: "draining", actions: ({ event }) => fail("INVALID_CONFIGURATION", event.error) }] },
      },
      planning: {
        on: onCancel,
        invoke: { src: "plan", onDone: [interruptedTransition,
          { guard: ({ event }) => event.output, target: "executing" },
          { target: "finalizing", actions: () => fail("PLANNING_FAILED") }],
        onError: [interruptedTransition, { target: "draining", actions: ({ event }) => fail("PLANNING_FAILED", event.error) }] },
      },
      executing: {
        on: onCancel,
        invoke: { src: "execute", onDone: [interruptedTransition, { target: "finalizing" }],
          onError: [interruptedTransition, { target: "draining", actions: ({ event }) =>
            fail(event.error instanceof Error && event.error.name === "CleanupError" ? "CLEANUP_FAILED" : "EXECUTION_FAILED", event.error) }] },
      },
      draining: {
        entry: () => ports.abort(),
        invoke: { src: "drain", onDone: "finalizing",
          onError: { target: "finalizing", actions: ({ event }) => fail("CLEANUP_FAILED", event.error) } },
        after: { cleanupLimit: { target: "finalizing", actions: () => fail("CLEANUP_FAILED", new Error("Cleanup deadline exceeded.")) } },
      },
      finalizing: {
        on: { CANCEL: { actions: () => ports.cancelObservation(false, expired()) } },
        invoke: { src: "commit", onDone: [
          { guard: () => Boolean(reason), target: "failed" },
          { guard: () => cancellation, target: "cancelled" },
          { target: "completed" }],
        onError: { target: "failed", actions: ({ event }) => fail("COMMIT_FAILED", event.error) } },
        after: { commitLimit: { target: "failed", actions: () => fail("COMMIT_FAILED", new Error("Commit deadline exceeded.")) } },
      },
      completed: { type: "final" }, cancelled: { type: "final" }, failed: { type: "final" },
    },
  });
  function result(): Terminal {
    if (reason) return { outcome: "failed", reason, failures };
    if (cancellation) return { outcome: "cancelled", reason: "CANCELLED", failures };
    return { outcome: "completed", reason: "COMPLETED", failures };
  }
  return { machine, result };
}

export async function runAnalysisLifecycle(ports: RunLifecycle): Promise<Terminal> {
  const { machine, result } = createRunMachine(ports);
  const actor = createActor(machine);
  const abort = () => actor.send({ type: "CANCEL" });
  const subscription = actor.subscribe(({ value }) => {
    if (typeof value === "string") ports.transition?.(value);
  });
  const timer = ports.deadlineMs === undefined ? undefined : setTimeout(abort, Math.max(0, ports.deadlineMs - ports.now()));
  ports.signal?.addEventListener("abort", abort, { once: true });
  try {
    const done = toPromise(actor);
    actor.start();
    if (ports.signal?.aborted || (ports.deadlineMs !== undefined && ports.deadlineMs <= ports.now())) abort();
    await done;
    return result();
  } finally {
    clearTimeout(timer);
    ports.signal?.removeEventListener("abort", abort);
    subscription.unsubscribe();
    actor.stop();
  }
}
