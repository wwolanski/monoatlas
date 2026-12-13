import { createActor } from "xstate";

import type { ProviderTask } from "#src/features/analysis/application/ports/out/types/provider-launch-port.js";
import { workMachine } from "#src/features/analysis/application/state/workflows/work-machine.js";
import { createWorkEffects } from "#src/features/analysis/application/work-attempt.js";
import type { WorkOptions, WorkResult } from "#src/features/analysis/application/work-attempt.types.js";

interface SchedulerOptions extends WorkOptions {
  tasks: readonly ProviderTask[];
  capacity: number;
  nextLease?: () => string;
  clock?: {
    now(): number;
    setTimeout(callback: () => void, delay: number): unknown;
    clearTimeout(id: unknown): void;
  };
}

function resolvePlan({ tasks, signal, capacity, timeoutMs, cleanupTimeoutMs = 6000, deadlineMs }: SchedulerOptions) {
  if (!Array.isArray(tasks)) throw new TypeError("Provider pool tasks must be an array.");
  if (signal !== undefined && (typeof signal?.aborted !== "boolean" || typeof signal.addEventListener !== "function" ||
      typeof signal.removeEventListener !== "function")) throw new TypeError("Provider pool signal must be an AbortSignal.");
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError("Provider capacity must be positive.");
  if (deadlineMs !== undefined && !Number.isFinite(deadlineMs)) throw new RangeError("Invalid host deadline.");
  for (const delay of [timeoutMs, cleanupTimeoutMs]) {
    if (!Number.isSafeInteger(delay) || delay < 1 || delay > 2147483647) throw new RangeError("Invalid work deadline.");
  }
  const plan = tasks.map((task: ProviderTask, index) => {
    if (typeof task?.id !== "string" || !task.id.trim()) throw new TypeError(`Provider pool task ${index} requires a non-empty id.`);
    if (task.context != null && (typeof task.context !== "object" || Array.isArray(task.context))) {
      throw new TypeError(`Provider pool task ${index} context must be an object.`);
    }
    const workId = task.workId ?? `W${index + 1}`;
    if (typeof workId !== "string" || !workId.trim()) throw new TypeError("Provider and work IDs are required.");
    if (task.transientRead) {
      const { maxAttempts, delayMs } = task.transientRead;
      const write = task.context?.fix === true || Array.isArray(task.context?.eslintArgs) && task.context.eslintArgs.includes("--fix");
      if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || !Number.isSafeInteger(delayMs) || delayMs < 0 ||
          delayMs > 2147483647 || write || task.id === "typecheck-project" || task.id === "extensions") {
        throw new TypeError("Invalid transient read policy.");
      }
    }
    if (task.cached && (task.skip || task.cached.result.id !== task.id || task.cached.result.error ||
        task.cached.result.output === undefined || !/^(?:sha256:)?[0-9a-f]{64}$/.test(task.cached.producerDigest))) throw new TypeError("Invalid cached work.");
    return { task, workId, prerequisites: [...(task.prerequisites ?? [])] };
  });
  const byId = new Map(plan.map((item) => [item.workId, item]));
  if (byId.size !== plan.length) throw new TypeError("Duplicate work ID.");
  const visited = new Set<string>();
  const visiting = new Set<string>();
  function visit(workId: string) {
    if (visited.has(workId)) return;
    if (visiting.has(workId)) throw new TypeError("Cyclic work prerequisites.");
    const item = byId.get(workId);
    if (!item) throw new TypeError("Unknown work prerequisite.");
    visiting.add(workId);
    item.prerequisites.forEach(visit);
    visiting.delete(workId);
    visited.add(workId);
  }
  byId.forEach(({ workId }) => visit(workId));
  return plan;
}

// The planner supplies dispatch priority. Responses retain that same index,
// including failures and work that never needed a worker.
export async function scheduleProviderWork(options: SchedulerOptions): Promise<WorkResult[]> {
  const plan = resolvePlan(options);
  if (!plan.length) return [];
  const { signal, capacity, clock } = options;
  const now = clock ? () => clock.now() : () => performance.now();
  const results = new Map<string, WorkResult>();
  const ordered: WorkResult[] = [];
  const leases = new Set<string>();
  const causes = new Map<string, string>();
  let leaseSequence = 0;
  let draining = false;
  let queued = false;
  const workers = plan.map(({ task, workId, prerequisites }) => {
    const work = createWorkEffects(task, workId, options, now, options.nextLease ?? (() => `L${++leaseSequence}`));
    const actor = createActor(workMachine, { input: work.effects, ...(clock && { clock }) });
    return { task, workId, prerequisites, work, actor };
  });

  return new Promise((resolve) => {
    function drain() {
      if (draining) return;
      draining = true;
      for (const { actor, workId } of workers) {
        if (!results.has(workId)) actor.send({ type: "cancel" });
      }
    }
    function pump() {
      queued = false;
      if (results.size === workers.length) {
        signal?.removeEventListener("abort", drain);
        resolve(ordered);
        return;
      }
      if (draining || signal?.aborted) { drain(); return; }
      for (const { task, workId, prerequisites, actor } of workers) {
        if (draining) return;
        if (results.has(workId) || leases.has(workId)) continue;
        if (actor.getSnapshot().matches("pending")) {
          if (!prerequisites.every((id) => results.has(id))) continue;
          const blockedBy = prerequisites.find((id) => {
            const disposition = results.get(id)?.disposition;
            return disposition !== "completed" && disposition !== "cached";
          });
          if (blockedBy || task.skip || task.cached) {
            actor.send({ type: "bypass", blockedBy });
            continue;
          }
          actor.send({ type: "ready" });
        }
        if (!actor.getSnapshot().matches("ready")) continue;
        if (now() >= (options.deadlineMs ?? Infinity)) actor.send({ type: "expired" });
        else if (leases.size < capacity && !draining) {
          leases.add(workId);
          actor.send({ type: "grant" });
        }
      }
    }
    function requestPump() {
      if (queued) return;
      queued = true;
      queueMicrotask(pump);
    }
    for (const [index, { actor, work, workId }] of workers.entries()) {
      let previous = "pending";
      actor.subscribe(({ value }) => {
        if (value === previous) return;
        previous = String(value);
        if (value === "ready") {
          work.ready();
          requestPump();
        } else if (value === "settled" || value === "retryWait") {
          work.release(value === "retryWait");
          if (value === "settled") {
            const result = work.settle((id) => causes.get(id));
            const cause = work.cause();
            if (cause) causes.set(workId, cause);
            results.set(workId, result);
            ordered[index] = result;
            if (result.cleanupError) drain();
          }
          if (!results.get(workId)?.cleanupError) leases.delete(workId);
          requestPump();
        }
      });
      actor.start();
    }
    signal?.addEventListener("abort", drain, { once: true });
    pump();
  });
}
