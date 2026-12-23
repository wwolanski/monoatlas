import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { runWatchCommand } from "#cli/commands/watch.js";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

vi.mock(import("node:fs"), async (importOriginal) => {
  const actual = await importOriginal();
  const watch = new Proxy(actual.watch, {
    apply() { throw Object.assign(new Error("synthetic watcher limit"), { code: "EMFILE" }); },
  });
  return {
    ...actual,
    watch,
  };
});

vi.mock(import("node:child_process"), async (importOriginal) => {
  const actual = await importOriginal();
  const spawn = new Proxy(actual.spawn, {
    apply() {
      const child = new actual.ChildProcess();
      vi.spyOn(child, "kill").mockImplementation(() => {
        child.emit("close", null, "SIGTERM");
        return true;
      });
      setTimeout(() => child.emit("close", 0, null), 0);
      return child;
    },
  });
  return { ...actual, spawn };
});

const roots: string[] = [];

function git(root: string, ...args: string[]) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(" ")} failed`);
}

function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-watch-poll-"));
  roots.push(root);
  git(root, "init", "-q");
  git(root, "config", "user.name", "MonoAtlas tests");
  git(root, "config", "user.email", "monoatlas@example.test");
  setRespectGitignore(root, false);
  fs.writeFileSync(path.join(root, ".gitignore"), "ignored.ts\n");
  fs.writeFileSync(path.join(root, "base.ts"), "export {}\n");
  git(root, "add", ".gitignore", ".monoatlas/config.yaml", "base.ts");
  git(root, "commit", "-q", "-m", "base");
  return root;
}

function setRespectGitignore(root: string, respectGitignore: boolean) {
  const config = explicitFixtureConfig();
  config.tooling.respectGitignore = respectGitignore;
  const directory = path.join(root, ".monoatlas");
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "config.yaml"), JSON.stringify(config));
}

async function startPollingWatch(root: string) {
  const output: string[] = [];
  const controller = new AbortController();
  const running = runWatchCommand({ root, signal: controller.signal, write: (line) => output.push(line) });
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(output.some((line) => line.includes("using a one second repository scan"))).toBe(true);
    return { output, controller, running };
  } catch (error) {
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    await running;
    throw error;
  }
}

async function stopPollingWatch(watch: Awaited<ReturnType<typeof startPollingWatch>>) {
  watch.controller.abort();
  await vi.advanceTimersByTimeAsync(0);
  await watch.running;
}

afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("watch emergency polling", () => {
  it("refreshes a linked worktree on index-only membership and a legacy .gitignore edit", async () => {
    vi.useFakeTimers();
    const originalCache = process.env.MONOATLAS_ANALYSIS_CACHE;
    const root = repository();
    const cache = `${root}-cache`;
    roots.push(cache);
    process.env.MONOATLAS_ANALYSIS_CACHE = cache;
    const ignored = "ignored.ts";
    fs.writeFileSync(path.join(root, ignored), "export const ignored = true;\n");

    try {
      const legacy = await startPollingWatch(root);
      try {
        await vi.advanceTimersByTimeAsync(1000);
        fs.writeFileSync(path.join(root, ".gitignore"), "ignored.ts\n*.generated.ts\n");
        await vi.advanceTimersByTimeAsync(1000);
        await vi.advanceTimersByTimeAsync(300);
        expect(legacy.output.filter((line) => line === "[watch] refresh started.")).toHaveLength(2);
      } finally { await stopPollingWatch(legacy); }

      const worktree = `${root}-linked`;
      roots.push(worktree);
      git(root, "worktree", "add", "-q", "-b", "watch-poll-linked", worktree);
      setRespectGitignore(worktree, true);
      const worktreeIgnored = path.join(worktree, "ignored.ts");
      fs.writeFileSync(worktreeIgnored, "export const ignored = true;\n");
      const linked = await startPollingWatch(worktree);
      try {
        const bytes = fs.readFileSync(worktreeIgnored, "utf8");
        git(worktree, "add", "-f", "ignored.ts");
        expect(fs.readFileSync(worktreeIgnored, "utf8")).toBe(bytes);
        await vi.advanceTimersByTimeAsync(1000);
        await vi.advanceTimersByTimeAsync(300);
        expect(linked.output.filter((line) => line === "[watch] refresh started.")).toHaveLength(2);
      } finally { await stopPollingWatch(linked); }
    } finally {
      if (originalCache === undefined) delete process.env.MONOATLAS_ANALYSIS_CACHE;
      else process.env.MONOATLAS_ANALYSIS_CACHE = originalCache;
    }
  });
});
