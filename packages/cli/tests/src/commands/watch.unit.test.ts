import { afterEach, describe, expect, it, vi } from "vitest";

import { parseArguments } from "#cli/arguments.js";
import { createWatchQueue } from "#cli/commands/watch-queue.js";
import { ignoredWatchPath } from "#cli/commands/watch.js";

describe("watch command", () => {
  it("parses the optional check refresh", () => {
    expect(parseArguments(["watch"])).toMatchObject({ command: "watch", watchCheck: false });
    expect(parseArguments(["watch", "--check"])).toMatchObject({ command: "watch", watchCheck: true });
    expect(() => parseArguments(["watch", "--check=true"])).toThrow(/does not take a value/);
    expect(() => parseArguments(["watch", "--unknown"])).toThrow(/Unknown matlas watch option/);
  });

  it("ignores cache and dependency subtrees at any depth", () => {
    for (const relativePath of [
      ".monoatlas/.cache/analysis.sqlite",
      "packages/a/.cache/output.bin",
      ".git/objects/pack/file",
      "apps/web/test-results/.playwright-artifacts-0/traces/trace",
      "packages/a/node_modules/pkg/index.js",
      ".codegraph/index.json",
    ]) expect(ignoredWatchPath(relativePath)).toBe(true);
    expect(ignoredWatchPath(".monoatlas/config.yaml")).toBe(false);
    expect(ignoredWatchPath("packages/a/src/index.js")).toBe(false);
  });
});

describe("watch refresh queue", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("counts unique paths and keeps debouncing when the previous worker finishes mid-burst", async () => {
    vi.useFakeTimers();
    const first = Promise.withResolvers<void>();
    const refresh = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(undefined);
    const write = vi.fn();
    const queue = createWatchQueue({ refresh, write });
    queue.start();
    queue.change("a.ts");
    await vi.advanceTimersByTimeAsync(200);
    queue.change("b.ts");
    queue.change("a.ts");
    first.resolve();
    await vi.advanceTimersByTimeAsync(299);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(write).toHaveBeenCalledWith(expect.stringContaining("detected 2 new changes"));
    expect(refresh).toHaveBeenCalledTimes(2);
    queue.stop();
  });

  it("supersedes background indexing once per settled burst and waits for cleanup", async () => {
    vi.useFakeTimers();
    const first = Promise.withResolvers<void>();
    const refresh = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(undefined);
    const supersede = vi.fn();
    const queue = createWatchQueue({ refresh, supersede, write: vi.fn() });
    queue.start();
    queue.change("a.ts");
    queue.change("b.ts");
    await vi.advanceTimersByTimeAsync(300);
    expect(supersede).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledOnce();
    first.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledTimes(2);
    queue.stop();
  });

  it("merges multiple queued bursts and stops without starting another worker", async () => {
    vi.useFakeTimers();
    const first = Promise.withResolvers<void>();
    const refresh = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(undefined);
    const write = vi.fn();
    const queue = createWatchQueue({ refresh, write });
    queue.start();
    for (const file of ["a.ts", "b.ts", "b.ts"]) {
      queue.change(file);
      await vi.advanceTimersByTimeAsync(350);
    }
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(expect.stringContaining("detected 1 new change (distinct paths). Refresh queued."));
    first.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledTimes(2);
    queue.change("c.ts");
    queue.stop();
    await vi.advanceTimersByTimeAsync(500);
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
