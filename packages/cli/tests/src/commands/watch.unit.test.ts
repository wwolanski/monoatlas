import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { observeRepositorySelection } from "@monoatlas/analyzer/workspace";
import { afterEach, describe, expect, it, vi } from "vitest";

import { parseArguments } from "#cli/arguments.js";
import { createWatchQueue } from "#cli/commands/watch-queue.js";
import { ignoredWatchPath, ruleWatchDirectories, watchSelectionChanged } from "#cli/commands/watch.js";

const repositories: string[] = [];

function git(root: string, ...args: string[]) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(" ")} failed`);
  return result.stdout.trim();
}

describe("watch command", () => {
  afterEach(() => repositories.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

  it("parses the optional check refresh", () => {
    expect(parseArguments(["watch"])).toMatchObject({ command: "watch", watchCheck: false });
    expect(parseArguments(["watch", "--check"])).toMatchObject({ command: "watch", watchCheck: true });
    expect(() => parseArguments(["watch", "--check=true"])).toThrow(/does not take a value/);
    expect(() => parseArguments(["watch", "--unknown"])).toThrow(/Unknown matlas watch option/);
  });

  it("skips the selection engine's hard boundaries and only its own analysis cache", () => {
    for (const relativePath of [
      ".monoatlas/.cache/analysis.sqlite",
      ".git/objects/pack/file",
      ".codegraph/index.json",
      ".monoatlas-cache/index.sqlite",
      "packages/a/node_modules/pkg/index.js",
    ]) expect(ignoredWatchPath(relativePath)).toBe(true);
    for (const relativePath of ["packages/a/.cache/output.bin", "apps/web/test-results/expected.json",
      "apps/web/playwright-report/index.html"]) expect(ignoredWatchPath(relativePath)).toBe(false);
    expect(ignoredWatchPath(".monoatlas/config.yaml")).toBe(false);
    expect(ignoredWatchPath("packages/a/src/index.js")).toBe(false);
  });

  it("refreshes when membership changes even if the policy digest stays the same", () => {
    const previous = { digest: "rules-and-index", summary: { membershipDigest: "files-a" } };
    const next = { digest: "rules-and-index", summary: { membershipDigest: "files-b" } };
    expect(watchSelectionChanged(previous, next, "policy", "policy")).toBe(true);
    expect(watchSelectionChanged(previous, previous, "policy-a", "policy-b")).toBe(true);
    expect(watchSelectionChanged(previous, previous, "policy", "policy")).toBe(false);
  });

  it("watches rule ancestors above a subdirectory root and directories containing existing rule files", () => {
    expect(ruleWatchDirectories("/repo/apps/web", "/repo", ["/repo/.gitignore", "/external/.gitignore"])).toEqual([
      "/external", "/repo", "/repo/apps", "/repo/apps/web",
    ]);
  });

  it("detects a linked-worktree index-only membership change through selection polling identity", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-watch-worktree-"));
    const worktree = `${root}-linked`;
    repositories.push(root, worktree);
    fs.mkdirSync(root, { recursive: true });
    git(root, "init", "-q");
    git(root, "config", "user.name", "MonoAtlas tests");
    git(root, "config", "user.email", "monoatlas@example.test");
    fs.writeFileSync(path.join(root, ".gitignore"), "ignored.ts\n");
    fs.writeFileSync(path.join(root, "base.ts"), "export {}\n");
    git(root, "add", ".gitignore", "base.ts");
    git(root, "commit", "-q", "-m", "base");
    git(root, "worktree", "add", "-q", "-b", "watch-linked-test", worktree);
    const contents = "export const ignored = true;\n";
    fs.writeFileSync(path.join(worktree, "ignored.ts"), contents);
    const before = observeRepositorySelection(worktree);
    expect(before.classify("ignored.ts")).toMatchObject({ visible: false, tracked: false });
    expect(before.indexPaths).toEqual([path.join(root, ".git", "worktrees", path.basename(worktree), "index")]);

    git(worktree, "add", "-f", "ignored.ts");
    const after = observeRepositorySelection(worktree);
    expect(fs.readFileSync(path.join(worktree, "ignored.ts"), "utf8")).toBe(contents);
    expect(after.classify("ignored.ts")).toMatchObject({ visible: true, tracked: true });
    expect(watchSelectionChanged(before, after, "policy", "policy")).toBe(true);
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
