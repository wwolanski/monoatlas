import { describe, expect, it } from "vitest";

import type { ProviderLaunch, ProviderReply, ProviderTask } from "#src/features/analysis/application/ports/out/types/provider-launch-port.js";
import { workMachine } from "#src/features/analysis/application/state/workflows/work-machine.js";
import { createRunEmitter } from "#src/features/analysis/composition/run-emitter.js";
import { scheduleProviderWork } from "#src/features/analysis/composition/workflow-state/work-scheduler.js";
import type { RunEvent, RunObservation } from "#src/features/analysis/domain/run-types.types.js";

interface TestHandle {
  request: ProviderLaunch;
  cleanup: PromiseWithResolvers<void>;
  reply: PromiseWithResolvers<ProviderReply>;
  success(output?: unknown): void;
  error(code: string): void;
  cancelled?: string;
}

type Options = Parameters<typeof scheduleProviderWork>[0];

function fixture(tasks: ProviderTask[] = [{ id: "tools" }], overrides: Partial<Options> = {}) {
  let time = 0;
  const timers = new Map<() => void, number>();
  const clock: NonNullable<Options["clock"]> = {
    now: () => time,
    setTimeout(callback, delay) {
      timers.set(callback, time + delay);
      return callback;
    },
    clearTimeout(id) { if (typeof id === "function") timers.delete(id as () => void); },
  };
  const events: RunObservation[] = [];
  const handles: TestHandle[] = [];
  const controller = new AbortController();
  const result = scheduleProviderWork({
    tasks, clock, capacity: 1, timeoutMs: 100, cleanupTimeoutMs: 30, signal: controller.signal,
    inputUnchanged: () => true,
    emit(event) { events.push(event); return "e" + events.length; },
    launch(request) {
      const reply = Promise.withResolvers<ProviderReply>();
      const cleanup = Promise.withResolvers<void>();
      const handle: TestHandle = {
        request, cleanup, reply,
        success(output = {}) { reply.resolve({ id: request.task.id, output }); },
        error(code) { reply.resolve({ id: request.task.id, error: { code, message: "Failed" } }); },
      };
      handles.push(handle);
      return { promise: reply.promise, cleanup: cleanup.promise, cancel(code) { handle.cancelled = code; }, resourceId: "private" };
    },
    ...overrides,
  });
  return {
    result, handles, events, timers,
    cancel() { controller.abort(); },
    tick(delta: number, deliver = true) {
      time += delta;
      if (deliver) for (const [callback, at] of [...timers]) {
        if (at <= time && timers.delete(callback)) callback();
      }
    },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const transientRead = { maxAttempts: 2, delayMs: 20 };

describe("provider work machine", () => {
  it("derives the state inventory from the executable graph", () => {
    const { states } = workMachine;
    const reachable = new Set(["pending"]);
    const nodes = new Map(Object.values(states).map((state) => [state.key, state]));
    for (const key of reachable) {
      const state = nodes.get(key);
      if (!state) throw new Error("Missing work state " + key);
      for (const transitions of state.transitions.values()) {
        for (const transition of transitions) for (const target of transition.target ?? []) reachable.add(target.key);
      }
    }
    expect([...reachable].sort()).toEqual(Object.keys(states).sort());
    expect(states.settled.type).toBe("final");
  });

  it("emits schema-valid observations with causal links and opaque leases", async () => {
    const events: RunEvent[] = [];
    const emitter = createRunEmitter({ onRunEvent: (event) => events.push(event) });
    emitter.emit({ type: "RUN_OPENED", command: "check" });
    const f = fixture([{ id: "tools", transientRead }, { id: "clients", prerequisites: ["W1"] }], { emit: (event) => emitter.emit(event) });
    f.handles[0].error("TRANSIENT_FAILURE");
    f.handles[0].cleanup.resolve();
    await flush();
    f.tick(20);
    await flush();
    f.tick(80);
    f.handles[1].success();
    await flush();
    f.handles[1].cleanup.resolve();
    await f.result;
    await emitter.flush();
    expect(events.map((event) => event.type)).toEqual([
      "RUN_OPENED", "WORK_READY", "ATTEMPT_STARTED", "REPLY_ACCEPTED", "CLEANUP_CONFIRMED", "RETRY_SCHEDULED",
      "WORK_READY", "ATTEMPT_STARTED", "DEADLINE_REACHED", "REPLY_IGNORED", "CLEANUP_CONFIRMED", "WORK_SETTLED", "WORK_SETTLED",
    ]);
    expect(events.filter((event) => event.lease).map((event) => event.lease)).toEqual(["L1", "L1", "L2", "L2"]);
    expect(events.at(-1)).toMatchObject({ disposition: "blocked", causeId: events.at(-2)?.eventId });
  });

  it("bounds leases through cleanup, blocks descendants and preserves sibling order", async () => {
    const f = fixture([{ id: "one" }, { id: "two" }, { id: "three", prerequisites: ["W1"] }, { id: "four" }], { capacity: 2 });
    const [one, two] = f.handles;
    two.success();
    await flush();
    expect(f.handles).toHaveLength(2);
    f.tick(5);
    two.cleanup.resolve();
    await flush();
    expect(f.handles[2].request.task.id).toBe("four");
    one.error("PROVIDER_ERROR");
    one.cleanup.resolve();
    f.handles[2].success();
    f.handles[2].cleanup.resolve();
    const results = await f.result;
    expect(results.map((item) => item.disposition)).toEqual(["failed", "completed", "blocked", "completed"]);
    expect(results[2]).toMatchObject({ blockedBy: "W1", attempts: [] });
    expect(results[3].attempts[0].queueWaitMs).toBe(5);
    expect(f.timers.size).toBe(0);
  });

  it("handles skipped, unavailable, cached and cancelled work without a launch", async () => {
    const f = fixture([{ id: "one", skip: "skipped" }, { id: "two", skip: "unavailable" },
      { id: "three", cached: { result: { id: "three", output: {} }, producerDigest: "a".repeat(64) } }]);
    expect((await f.result).map((item) => item.disposition)).toEqual(["skipped", "unavailable", "cached"]);
    expect(f.handles).toHaveLength(0);
    const aborted = fixture(undefined, { signal: AbortSignal.abort() });
    expect(await aborted.result).toMatchObject([{ disposition: "cancelled", attempts: [] }]);
    expect(aborted.handles).toHaveLength(0);
  });

  it("rejects cycles and bad budgets before effects, including empty plans", async () => {
    await expect(fixture([{ id: "tools", prerequisites: ["W1"] }]).result).rejects.toThrow("Cyclic");
    await expect(fixture([{ id: "tools", prerequisites: ["bad"] }]).result).rejects.toThrow("Unknown");
    await expect(fixture([], { capacity: 0 }).result).rejects.toThrow("capacity");
    await expect(fixture([], { timeoutMs: 2147483648 }).result).rejects.toThrow("deadline");
    expect(await fixture([]).result).toEqual([]);
  });

  it.each([true, false])("rejects receipt at deadline, timer delivered = %s", async (deliver) => {
    const f = fixture();
    f.tick(100, deliver);
    const [handle] = f.handles;
    handle.success();
    await flush();
    expect(handle.cancelled).toBe("PROVIDER_TIMEOUT");
    f.cancel();
    handle.cleanup.resolve();
    expect(await f.result).toMatchObject([{ disposition: "timed-out" }]);
    expect(f.events.map((event) => event.type)).toContain("REPLY_IGNORED");
    expect(f.timers.size).toBe(0);
  });

  it("preserves a reply accepted before cancellation and removes queued work", async () => {
    const f = fixture([{ id: "tools" }, { id: "clients" }]);
    const [handle] = f.handles;
    handle.success();
    await flush();
    f.cancel();
    handle.cleanup.resolve();
    expect(await f.result).toMatchObject([{ disposition: "completed" }, { disposition: "cancelled", attempts: [] }]);
    expect(handle.cancelled).toBeUndefined();
  });

  it("quarantines an expired cleanup and retains the cancellation cause", async () => {
    const f = fixture();
    f.cancel();
    f.tick(30);
    expect(await f.result).toMatchObject([{ disposition: "failed", error: { code: "PROVIDER_CANCELLED" },
      cleanupError: { resourceId: "private" }, attempts: [{ reason: "CANCELLED" }] }]);
    expect(JSON.stringify(f.events)).not.toContain("private");
    expect(f.timers.size).toBe(0);
  });

  it("stops admissions on cleanup rejection and discards uncommitted results", async () => {
    const f = fixture([{ id: "tools" }, { id: "servers" }]);
    f.handles[0].success();
    f.handles[0].cleanup.reject(new Error());
    const results = await f.result;
    expect(results[0].cleanupError?.code).toBe("PROVIDER_CLEANUP");
    expect(results[0]).not.toHaveProperty("output");
    expect(results[1].attempts).toEqual([]);
  });

  it("prevents a sibling waiting on cleanup from retrying after fatal cleanup", async () => {
    const f = fixture([{ id: "tools", transientRead }, { id: "clients" }], { capacity: 2 });
    const [tools, clients] = f.handles;
    tools.error("TRANSIENT_FAILURE");
    clients.success();
    clients.cleanup.reject(new Error());
    await flush();
    tools.cleanup.resolve();
    expect((await f.result).map((result) => result.disposition)).toEqual(["failed", "failed"]);
    expect(f.handles).toHaveLength(2);
    expect(f.timers.size).toBe(0);
  });

  it("rejects foreign and conflicting replies without retrying", async () => {
    const f = fixture([{ id: "tools", transientRead }, { id: "clients" }], { capacity: 2 });
    const [tools, clients] = f.handles;
    tools.reply.resolve({ id: "clients", output: {} });
    tools.cleanup.resolve();
    clients.success();
    clients.cleanup.reject(Object.assign(new Error(), { code: "PROVIDER_PROTOCOL" }));
    const results = await f.result;
    expect(results.map((entry) => entry.error?.code)).toEqual(["PROVIDER_PROTOCOL", "PROVIDER_PROTOCOL"]);
    expect(results.every((entry) => !entry.output && !entry.cleanupError)).toBe(true);
    expect(f.events).toContainEqual(expect.objectContaining({ type: "REPLY_IGNORED", reason: "INVALID_REPLY" }));
  });

  it("isolates rejected promises, thrown launches and observation failures", async () => {
    const f = fixture([{ id: "tools" }, { id: "clients" }], {
      launch({ task }) {
        if (task.id === "tools") throw new Error();
        return { promise: Promise.reject(new Error()), cleanup: Promise.resolve(), cancel() {} };
      },
      emit() { throw new Error(); },
    });
    expect((await f.result).map((entry) => entry.error?.code)).toEqual(["WORKER_START", "PROVIDER_ERROR"]);
    expect(f.timers.size).toBe(0);
  });

  it("accounts for queue time against a hard host deadline", async () => {
    const f = fixture([{ id: "tools" }, { id: "clients" }], { deadlineMs: 65 });
    expect(f.handles[0].request.timeoutMs).toBe(65);
    f.tick(20);
    f.handles[0].success();
    f.handles[0].cleanup.resolve();
    await flush();
    expect(f.handles[1].request).toMatchObject({ timeoutMs: 45, hostDeadlineMs: 65 });
    f.handles[1].success();
    f.handles[1].cleanup.resolve();
    expect((await f.result).map((item) => item.attempts[0].queueWaitMs)).toEqual([0, 20]);
    const expired = fixture(undefined, { deadlineMs: 0 });
    expect(await expired.result).toMatchObject([{ disposition: "timed-out", attempts: [] }]);
  });

  it("rechecks input identity after a retry has waited for a lease", async () => {
    let unchanged = true;
    const f = fixture([{ id: "tools", transientRead }, { id: "clients" }], { inputUnchanged: () => unchanged });
    f.handles[0].error("TRANSIENT_FAILURE");
    f.handles[0].cleanup.resolve();
    await flush();
    f.tick(20);
    await flush();
    unchanged = false;
    f.handles[1].success();
    f.handles[1].cleanup.resolve();
    expect(await f.result).toMatchObject([
      { retryDenied: "INPUTS_CHANGED", error: { code: "TRANSIENT_FAILURE" } }, { disposition: "completed" },
    ]);
    expect(f.handles).toHaveLength(2);
  });

  it("rejects retry for writes, extension effects and contradictory compiler findings", async () => {
    await expect(fixture([{ id: "tools", context: { eslintArgs: ["--fix"] }, transientRead }]).result).rejects.toThrow("policy");
    await expect(fixture([{ id: "extensions", transientRead }]).result).rejects.toThrow("policy");
    const f = fixture([{ id: "typecheck-project", context: { job: { projectId: "tsconfig.json" } } }]);
    f.handles[0].success({ coldFallback: true, projectId: "tsconfig.json", diagnostics: [{}], errors: [] });
    f.handles[0].cleanup.resolve();
    expect(await f.result).toMatchObject([{ error: { code: "PROVIDER_PROTOCOL" } }]);
    expect(f.handles).toHaveLength(1);
  });

  it("runs a single cold fallback within the original project budget", async () => {
    const events: RunEvent[] = [];
    const emitter = createRunEmitter({ onRunEvent: event => events.push(event) });
    emitter.emit({ type: "RUN_OPENED", command: "typecheck" });
    const f = fixture([{ id: "typecheck-project" }], { emit: (event) => emitter.emit(event) });
    f.tick(70);
    f.handles[0].success({ coldFallback: true, diagnostics: [], errors: [] });
    f.handles[0].cleanup.resolve();
    await flush();
    f.tick(0);
    await flush();
    expect(f.handles[1].request).toMatchObject({ cold: true, attempt: 2, timeoutMs: 30, task: { context: { cold: true } } });
    f.handles[1].success({ coldFallback: true, diagnostics: [], errors: [] });
    f.handles[1].cleanup.resolve();
    expect(await f.result).toMatchObject([{ disposition: "failed", attempts: [{ attempt: 1 }, { attempt: 2 }] }]);
    await emitter.flush();
    expect(events.filter(event => event.type === "RETRY_SCHEDULED")).toMatchObject([
      { attempt: 1, reason: "COLD_FALLBACK" },
    ]);
    expect(events.filter(event => event.reason === "COLD_FALLBACK_REJECTED")).toMatchObject([
      { type: "REPLY_ACCEPTED", attempt: 2 }, { type: "WORK_SETTLED", disposition: "failed" },
    ]);
    expect(events.every((event, index) => event.seq === index + 1)).toBe(true);
    expect(f.timers.size).toBe(0);
  });

  it.each(["changed", "cancelled", "expired", "exhausted"])("bounds transient retries when %s", async (cause) => {
    const f = fixture([{ id: "tools", transientRead }], { inputUnchanged: () => cause !== "changed", deadlineMs: 40 });
    f.handles[0].error("TRANSIENT_FAILURE");
    f.handles[0].cleanup.resolve();
    await flush();
    if (cause === "cancelled") f.cancel();
    f.tick(cause === "expired" ? 40 : 20);
    await flush();
    if (cause === "exhausted") {
      f.handles[1].error("TRANSIENT_FAILURE");
      f.handles[1].cleanup.resolve();
    }
    const [result] = await f.result;
    expect(result.attempts).toHaveLength(cause === "exhausted" ? 2 : 1);
    expect(result.error?.code).toBe(cause === "cancelled" ? "PROVIDER_CANCELLED" : "TRANSIENT_FAILURE");
    expect(f.timers.size).toBe(0);
  });
});
