import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useOperationRun } from "@web/features/operations/ui/hooks/use-operation-run.js";

import type { OperationHistory, OperationRun, OperationsRunnerPort } from "@web/features/operations/application/use-cases/operations-runner.types.js";

const command: OperationRun = {
  id: "first", state: "completed", startedAt: "2026-01-01",
  stdout: "completed", stderr: "", outputTruncated: { stdout: false, stderr: false },
};
const rows: OperationHistory = { events: [], gaps: [{ from: 1, to: 2 }], eventsDrained: true };

function client(overrides: Partial<OperationsRunnerPort>): OperationsRunnerPort {
  return {
    workspace: () => Promise.resolve({ root: "/repo", label: "repo" }),
    restore: () => Promise.resolve(command),
    forget: vi.fn(),
    start: () => Promise.resolve({ ...command, id: "second" }),
    status: id => Promise.resolve({ ...command, id }),
    history: async function* () { yield Promise.resolve(rows); },
    cancel: vi.fn(),
    output: () => Promise.resolve(new Blob()),
    ...overrides,
  };
}

describe("useOperationRun", () => {
  it("drains events on reconnect after completion and keeps gaps visible after eviction", async () => {
    const runner = client({
      history: async function* () {
        yield Promise.resolve({ ...rows, eventsDrained: false });
        throw new Error("Run evicted.");
      },
    });
    const { result } = renderHook(() => useOperationRun(runner));
    await waitFor(() => expect(result.current.eventError).toContain("evicted"));
    expect(result.current.run).toEqual(command);
    expect(result.current.gaps).toEqual(rows.gaps);
    expect(result.current.eventsDrained).toBe(false);
  });

  it("aborts obsolete event requests and ignores downloads after selection changes", async () => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    let selected: AbortSignal | undefined;
    const runner = client({
      history: async function* (id, signal) {
        if (id !== command.id) return;
        selected = signal;
        await pending;
        yield rows;
      },
      output: async () => { await pending; throw new Error("late error"); },
    });
    const { result } = renderHook(() => useOperationRun(runner));
    await waitFor(() => expect(selected).toBeDefined());
    await act(async () => {
      const download = result.current.loadOutput();
      await result.current.start(["check"]);
      finish();
      await download;
    });
    expect(selected?.aborted).toBe(true);
    expect(result.current.run?.id).toBe("second");
    expect(result.current.gaps).toEqual([]);
    expect(result.current.downloadError).toBe("");
  });

  it("locks duplicate submissions and treats a successful DELETE as pending until process settlement", async () => {
    const start = vi.fn(() => Promise.resolve({ ...command, state: "running" as const }));
    const runner = client({
      restore: () => Promise.resolve(null),
      start,
      status: () => Promise.resolve({ ...command, state: "running" }),
    });
    const { result } = renderHook(() => useOperationRun(runner));
    await waitFor(() => expect(result.current.loadingWorkspace).toBe(false));
    await act(async () => {
      const attempt = result.current.start(["check"]);
      expect(await result.current.start(["check"])).toBe(false);
      await attempt;
    });
    expect(start).toHaveBeenCalledOnce();
    await act(() => result.current.cancel());
    expect(runner.cancel).toHaveBeenCalledOnce();
    expect(result.current.cancelling).toBe(true);
    expect(result.current.hasActiveRun).toBe(true);
  });

  it("does not grant report inspection for a short download", async () => {
    const capture = { bytes: 42, complete: true };
    const runner = client({ restore: () => Promise.resolve({ ...command, outputDownloads: { stdout: capture, stderr: capture } }) });
    const { result } = renderHook(() => useOperationRun(runner));
    await waitFor(() => expect(result.current.run).toBeTruthy());
    await act(() => result.current.loadOutput());
    expect(result.current.downloadError).toContain("incomplete");
    expect(result.current.fullStdout).toBeNull();
  });
});
