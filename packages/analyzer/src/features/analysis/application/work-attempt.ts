import type { ProviderError, ProviderHandle, ProviderLaunch, ProviderReply, ProviderTask } from "#src/features/analysis/application/ports/out/provider-launch-port.js";
import type { WorkEffects } from "#src/features/analysis/application/state/workflows/work-machine.js";
import { shouldRetryCompilerCold } from "#src/features/analysis/domain/compiler-retry.js";
import type { RunObservation } from "#src/features/analysis/domain/run-types.js";

export interface WorkOptions {
  runId?: string;
  signal?: AbortSignal;
  timeoutMs: number;
  cleanupTimeoutMs?: number;
  deadlineMs?: number;
  launch(request: ProviderLaunch): ProviderHandle;
  inputUnchanged?(task: ProviderTask): boolean;
  emit?(event: RunObservation): string;
}

interface Attempt {
  attempt: number;
  lease: string;
  startedAtMs: number;
  queueWaitMs: number;
  endedAtMs?: number;
  reason?: string;
  error?: { code: string };
}

export interface WorkResult extends ProviderReply {
  attempts: Attempt[];
  workId: string;
  cleanupError?: ProviderError & { resourceId?: string };
  blockedBy?: string;
  retryDenied?: string;
  disposition: "completed" | "failed" | "cancelled" | "timed-out" | "blocked" | "skipped" | "unavailable" | "cached";
}

function validReply(reply: ProviderReply, task: ProviderTask) {
  if (!reply || reply.id !== task.id) return false;
  if (reply.error !== undefined) {
    return reply.output === undefined && typeof reply.error?.code === "string" && typeof reply.error.message === "string";
  }
  const output = reply.output;
  if (!output || typeof output !== "object" || Array.isArray(output)) return false;
  const job = task.context?.job;
  if (task.id === "typecheck-project" && job && typeof job === "object" && "projectId" in job &&
      (!("projectId" in output) || output.projectId !== job.projectId)) return false;
  if (!("coldFallback" in output)) return true;
  return reply.id === "typecheck-project" && output.coldFallback === true && !("record" in output) &&
    "diagnostics" in output && Array.isArray(output.diagnostics) && !output.diagnostics.length &&
    "errors" in output && Array.isArray(output.errors) && !output.errors.length;
}

interface WorkAttempt {
  effects: WorkEffects;
  ready(): void;
  release(retry: boolean): void;
  cause(): string | undefined;
  settle(prerequisiteCause: (id: string) => string | undefined): WorkResult;
}

export function createWorkEffects(
  task: ProviderTask, workId: string, options: WorkOptions, now: () => number, nextLease: () => string,
): WorkAttempt {
  const { id } = task;
  const { timeoutMs, cleanupTimeoutMs = 6000, deadlineMs = Infinity, runId = "local" } = options;
  const attempts: Attempt[] = [];
  let result: WorkResult = { id, attempts, workId, disposition: "completed" };
  let handle: ProviderHandle | undefined;
  let controller: AbortController;
  let cleanup: Promise<"released" | "cleanupFailed" | "protocolFault">;
  let deadline = deadlineMs;
  let cleanupDeadline = Infinity;
  let queued = now();
  let active: Attempt | undefined;
  let causeId: string | undefined;
  let cold = false;
  let stopRetry = false;
  let phase = "pending";
  let reason = "SUCCESS";
  const observe = (event: RunObservation) => {
    try {
      causeId = options.emit?.({ workId, bindingIds: task.bindingIds ?? [], causeId, ...event });
    } catch { /* Observation failures cannot prevent resource release. */ }
  };
  function transition(to: string, event: RunObservation) {
    const from = phase;
    phase = to;
    observe({ ...event, from, to });
  }
  function fail(code: string, message: string, disposition: WorkResult["disposition"] = "failed") {
    const elapsed = active ? Math.max(0, now() - active.startedAtMs) : 0;
    result = { id, attempts, workId, disposition, error: { code, message },
      performance: { name: id, durationMs: elapsed, cpuUserMicros: null, cpuSystemMicros: null, maxRssKiB: null } };
  }
  const effects: WorkEffects = {
    start(send) {
      const attempt = attempts.length + 1;
      const startedAtMs = now();
      deadline = Math.min(deadline, startedAtMs + timeoutMs);
      const lease = nextLease();
      active = { attempt, lease, startedAtMs, queueWaitMs: Math.max(0, startedAtMs - queued) };
      attempts.push(active);
      controller = new AbortController();
      transition("running", { type: "ATTEMPT_STARTED", attempt, lease, reason: "STARTED", remainingMs: effects.remaining() });
      handle = undefined;
      if (options.signal?.aborted || effects.remaining() <= 0) {
        cleanup = Promise.resolve("released");
        if (options.signal?.aborted) send({ type: "cancel" });
        else send({ type: "reply", attempt, reply: { id, error: { code: "PROVIDER_TIMEOUT", message: "Dispatch deadline expired." } } });
        return;
      }
      try {
        handle = options.launch({
          task: cold ? { ...task, context: { ...task.context, cold } } : task,
          runId, workId, attempt, inputDigest: task.inputDigest,
          timeoutMs: effects.remaining(), deadlineMs: deadline, hostDeadlineMs: options.deadlineMs,
          cleanupTimeoutMs, signal: controller.signal, cold,
        });
        cleanup = handle.cleanup.then(() => "released" as const, (error: unknown) =>
          error instanceof Error && "code" in error && error.code === "PROVIDER_PROTOCOL" ? "protocolFault" as const : "cleanupFailed" as const);
        handle.promise.then(
          (reply) => send({ type: "reply", attempt, reply }),
          () => send({ type: "reply", attempt, reply: { id, error: { code: "PROVIDER_ERROR", message: "Provider rejected." } } }),
        );
      } catch {
        cleanup = Promise.resolve(handle ? "cleanupFailed" : "released");
        send({ type: "reply", attempt, reply: { id, error: { code: "WORKER_START", message: "Provider launch failed." } } });
      }
    },
    stop(send) {
      cleanupDeadline = Math.min(deadlineMs, now() + cleanupTimeoutMs);
      if (active) {
        active.endedAtMs = now();
        active.reason = reason;
        active.error = result.error ? { code: reason } : undefined;
      }
      if (result.disposition === "cancelled" || result.disposition === "timed-out") {
        controller.abort();
        try { if (result.error) handle?.cancel(result.error.code, result.error.message); }
        catch { send({ type: "cleanupFailed" }); return; }
      }
      void cleanup.then((status) => {
        if (status === "cleanupFailed" || now() >= cleanupDeadline) send({ type: "cleanupFailed" });
        else send({ type: "released", protocolFault: status === "protocolFault" });
      });
    },
    accept(reply) {
      const attempt = attempts.length;
      cold = false;
      if (!validReply(reply, task)) {
        reason = "INVALID_REPLY";
        fail("PROVIDER_PROTOCOL", "Provider returned an invalid reply.");
      } else if (reply.error?.code === "PROVIDER_TIMEOUT" || reply.error?.code === "PROVIDER_CANCELLED") {
        const timeout = reply.error.code === "PROVIDER_TIMEOUT";
        reason = timeout ? "PROVIDER_TIMEOUT" : "CANCELLED";
        result = { ...reply, attempts, workId, disposition: timeout ? "timed-out" : "cancelled" };
        if (timeout) {
          transition("cleanup", { type: "DEADLINE_REACHED", attempt, reason });
          return;
        }
      } else if (reply.output && typeof reply.output === "object" && "coldFallback" in reply.output &&
          reply.output.coldFallback === true) {
        const retryCold = shouldRetryCompilerCold({ providerId: id, attempt, coldFallback: true });
        reason = retryCold ? "COLD_FALLBACK" : "COLD_FALLBACK_REJECTED";
        cold = retryCold;
        fail("PROVIDER_ERROR", retryCold
          ? "Restored compiler state did not yield recognized diagnostics."
          : "Compiler cold fallback was already used or is invalid for this provider.");
      } else {
        reason = reply.error?.code === "PROVIDER_PROTOCOL" ? "INVALID_REPLY" :
          reply.error?.code === "TRANSIENT_FAILURE" ? "TRANSIENT_FAILURE" : reply.error ? "PROVIDER_ERROR" : "SUCCESS";
        result = { ...reply, attempts, workId, disposition: reply.error ? "failed" : "completed" };
      }
      transition("cleanup", { type: reason === "INVALID_REPLY" ? "REPLY_IGNORED" : "REPLY_ACCEPTED", attempt, reason });
    },
    ignore(attempt) {
      observe({ type: "REPLY_IGNORED", attempt, reason: "LATE_REPLY", from: phase, to: phase });
    },
    bypass(blockedBy) {
      if (blockedBy) {
        reason = "PREREQUISITE_MISSING";
        fail("PROVIDER_BLOCKED", "A prerequisite did not complete.", "blocked");
        result.blockedBy = blockedBy;
      } else if (task.cached) {
        reason = "SUCCESS";
        result = { ...task.cached.result, attempts, workId, disposition: "cached" };
        observe({ type: "CACHE_HIT", producerDigest: task.cached.producerDigest });
      } else {
        reason = task.skip === "unavailable" ? "UNAVAILABLE" : "NOT_SELECTED";
        result.disposition = task.skip ?? "skipped";
      }
    },
    finish(kind) {
      if (kind === "cleanupFailed") {
        reason = "CLEANUP_FAILED";
        result.disposition = "failed";
        result.cleanupError = { code: "PROVIDER_CLEANUP", message: "Provider resource release was not confirmed.", resourceId: handle?.resourceId };
        delete result.output;
        result.error ??= result.cleanupError;
      } else if (kind === "protocolFault") {
        reason = "INVALID_REPLY";
        fail("PROVIDER_PROTOCOL", "Contradictory provider replies.");
        if (active) { active.reason = reason; active.error = result.error ? { code: reason } : undefined; }
      } else if (kind === "timeout") {
        if (!active && attempts.length) {
          reason = "RETRY_DENIED";
          result.retryDenied = reason;
          return;
        }
        reason = "PROVIDER_TIMEOUT";
        if (phase === "running") transition("cleanup", { type: "DEADLINE_REACHED", attempt: attempts.length, reason });
        fail("PROVIDER_TIMEOUT", `Provider analysis exceeded ${timeoutMs} ms.`, "timed-out");
      } else {
        reason = "CANCELLED";
        if (active) phase = "cleanup";
        fail("PROVIDER_CANCELLED", active ? "Provider analysis was cancelled." : "Provider analysis was cancelled before it started.", "cancelled");
      }
    },
    remaining: () => Math.max(0, Math.ceil(deadline - now())),
    cleanupRemaining: () => Math.max(0, Math.ceil(cleanupDeadline - now())),
    retryDelay: () => Math.min(cold ? 0 : task.transientRead?.delayMs ?? 0, effects.remaining()),
    current: (attempt) => active?.attempt === attempt,
    preventRetry() { stopRetry = true; },
    canRetry: () => !stopRetry && !options.signal?.aborted && (cold ||
      (reason === "TRANSIENT_FAILURE" && attempts.length < (task.transientRead?.maxAttempts ?? 1))),
    eligible() {
      if (!attempts.length) return true;
      let unchanged = false;
      try { unchanged = options.inputUnchanged?.(task) === true; } catch { /* A failed check cannot permit replay. */ }
      if (unchanged && effects.remaining() > 0) return true;
      reason = unchanged ? "RETRY_DENIED" : "INPUTS_CHANGED";
      result.retryDenied = reason;
      return false;
    },
  };
  return {
    effects,
    ready() {
      transition("ready", { type: "WORK_READY", reason: "READY" });
    },
    release(retry: boolean) {
      if (!active) return;
      const { attempt, lease } = active;
      observe({ type: result.cleanupError ? "CLEANUP_FAILED" : "CLEANUP_CONFIRMED", attempt, lease,
        resourceClass: task.resourceClass ?? "worker", reason: result.cleanupError ? "CLEANUP_FAILED" : "SUCCESS" });
      if (retry) {
        queued = now();
        transition("retryWait", { type: "RETRY_SCHEDULED", attempt, reason, delayMs: effects.retryDelay() });
      }
      active = undefined;
      handle = undefined;
    },
    cause() { return causeId; },
    settle(prerequisiteCause: (id: string) => string | undefined) {
      if (result.blockedBy) causeId = prerequisiteCause(result.blockedBy);
      transition("settled", { type: "WORK_SETTLED", disposition: result.disposition, reason });
      return result;
    },
  };
}
