import { describe, expect, it, vi } from "vitest";

import { runAnalysisLifecycle } from "#src/features/analysis/composition/workflow-state/run-runtime.js";

function fixture(overrides: { deadlineMs?: number } = {}) {
  const controller = new AbortController();
  const states: string[] = [];
  const ports = {
    signal: controller.signal, now: () => performance.now(), transition: (state: string) => states.push(state),
    load: vi.fn(() => Promise.resolve(true)), plan: vi.fn(() => Promise.resolve(true)), execute: vi.fn(async () => {}),
    commit: vi.fn(async () => {}), abort: vi.fn(), cancelObservation: vi.fn(),
    ...overrides,
  };
  return { controller, ports, states };
}

describe("analysis run lifecycle", () => {
  it("commits an empty plan exactly once", async () => {
    const { ports, states } = fixture();
    expect(await runAnalysisLifecycle(ports)).toMatchObject({ outcome: "completed", reason: "COMPLETED" });
    expect(states).toEqual(["loading", "planning", "executing", "finalizing", "completed"]);
    expect(ports.commit).toHaveBeenCalledOnce();
  });

  it.each([["load", "INVALID_CONFIGURATION"], ["plan", "PLANNING_FAILED"]] as const)("preserves %s rejection", async (phase, reason) => {
    const { ports } = fixture({ [phase]: () => Promise.resolve(false) });
    expect(await runAnalysisLifecycle(ports)).toMatchObject({ outcome: "failed", reason });
    expect(ports.execute).not.toHaveBeenCalled();
    expect(ports.commit).toHaveBeenCalledOnce();
  });

  it("accepts pre-abort before any provider or loader starts", async () => {
    const { ports, controller } = fixture();
    controller.abort();
    expect(await runAnalysisLifecycle(ports)).toMatchObject({ outcome: "cancelled" });
    expect(ports.load).not.toHaveBeenCalled();
    expect(ports.execute).not.toHaveBeenCalled();
    expect(ports.cancelObservation).toHaveBeenCalledWith(true, false);
  });

  it("drains the pending invocation and retains cleanup failure ahead of cancellation", async () => {
    const { ports, controller, states } = fixture();
    const failure = Object.assign(new Error("worker still live"), { name: "CleanupError" });
    ports.execute.mockImplementation(async () => { controller.abort(); await Promise.resolve(); throw failure; });
    expect(await runAnalysisLifecycle(ports)).toMatchObject({ outcome: "failed", reason: "CLEANUP_FAILED", failures: [failure] });
    expect(states).toContain("draining");
    expect(ports.commit).toHaveBeenCalledWith(true, [failure]);
  });

  it("rejects cancellation after commitment starts", async () => {
    const { ports, controller } = fixture();
    ports.commit.mockImplementation(() => { controller.abort(); return Promise.resolve(); });
    expect(await runAnalysisLifecycle(ports)).toMatchObject({ outcome: "completed" });
    expect(ports.cancelObservation).toHaveBeenCalledWith(false, false);
  });

  it("retains the first cause when commitment also fails", async () => {
    const { ports } = fixture();
    ports.execute.mockRejectedValue(new Error("broken provider"));
    ports.commit.mockRejectedValue(new Error("broken commit"));
    const result = await runAnalysisLifecycle(ports);
    expect(result.reason).toBe("COMMIT_FAILED");
    expect(result.failures.map(error => error instanceof Error ? error.message : String(error))).toEqual(["broken provider", "broken commit"]);
  });

  it("bounds unresponsive finalization against the host deadline", async () => {
    const { ports } = fixture({ deadlineMs: performance.now() + 40 });
    ports.commit.mockImplementation(() => new Promise<void>(() => {}));
    expect(await runAnalysisLifecycle(ports)).toMatchObject({ outcome: "failed", reason: "COMMIT_FAILED" });
  });
});
