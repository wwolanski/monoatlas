import { spawn, type ChildProcess } from "node:child_process";
import { type FSWatcher, watch as watchDirectory, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createWatchQueue } from "#cli/commands/watch-queue.js";
import { createSupervisor, relayWatchSupervisor } from "#cli/run-supervisor.js";
import type { WorkerSupervisor } from "#cli/run-supervisor.types.js";

const ignoredSegments = new Set([".cache", ".git", "node_modules", ".codegraph", "test-results", "playwright-report"]);
const workerPath = fileURLToPath(import.meta.url);

export function ignoredWatchPath(relativePath: string): boolean {
  return relativePath.split(/[\\/]+/).some((segment) => ignoredSegments.has(segment));
}

function closeWatchers(watchers: Map<string, FSWatcher>) {
  for (const watcher of watchers.values()) watcher.close();
  watchers.clear();
}

type Write = (message: string) => void;
type WatchOptions = {
  root?: string;
  repositoryRoot?: string;
  watchCheck?: boolean;
  signal?: AbortSignal;
  write?: Write;
  supervisor?: WorkerSupervisor;
};
type WatchResult = { ok: true; command: "watch"; diagnostics: never[]; errors: never[] };

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function runWorker(repositoryRoot: string, runCheck: boolean, write: Write, onChild: (child: ChildProcess | null) => void,
  supervisor?: WorkerSupervisor) {
  return new Promise<number>((resolve) => {
    const args = [workerPath, "--monoatlas-watch-worker", repositoryRoot, ...(runCheck ? ["--check"] : [])];
    const child = spawn(process.execPath, args, {
      cwd: repositoryRoot,
      env: { ...process.env },
      stdio: supervisor ? ["inherit", "inherit", "inherit", "ipc"] : "inherit",
    });
    if (supervisor) relayWatchSupervisor(child, supervisor);
    onChild(child);
    child.once("error", (error) => {
      write(`[watch] could not start refresh worker: ${message(error)}`);
      onChild(null);
      resolve(1);
    });
    child.once("close", (code, signal) => {
      if (signal && signal !== "SIGTERM" && signal !== "SIGINT") {
        write(`[watch] refresh worker stopped after ${signal}.`);
      }
      onChild(null);
      resolve(code ?? 1);
    });
  });
}

export async function runWatchCommand({ root, repositoryRoot, watchCheck = false, signal, write = console.log, supervisor }: WatchOptions = {}): Promise<WatchResult> {
  if (process.env.MONOATLAS_ANALYSIS_CACHE === "off") {
    throw new Error("matlas watch requires the analysis cache; unset MONOATLAS_ANALYSIS_CACHE=off before starting it.");
  }
  const absoluteRoot = path.resolve(repositoryRoot ?? root ?? process.cwd());
  const watchers = new Map<string, FSWatcher>();
  let stopping = false;
  let rescanTimer: NodeJS.Timeout | undefined;
  let recoveryTimer: NodeJS.Timeout | undefined;
  let pollingTimer: NodeJS.Timeout | undefined;
  let activeWorker: ChildProcess | null;
  let activeWorkerDone: Promise<number> = Promise.resolve(0);
  let polling = false;
  let previousSnapshot = new Map<string, string>();

  const queue = createWatchQueue({
    write,
    supersede: () => { if (!watchCheck) activeWorker?.kill("SIGTERM"); },
    refresh() {
      activeWorkerDone = runWorker(absoluteRoot, watchCheck, write, (child) => { activeWorker = child; }, supervisor);
      return activeWorkerDone;
    },
  });

  const scheduleRescan = (delay = 150) => {
    if (polling) return;
    clearTimeout(rescanTimer);
    rescanTimer = setTimeout(() => {
      try { rebuildWatchers(); }
      catch (error) {
        write(`[watch] directory scan failed; retrying: ${message(error)}`);
        clearTimeout(recoveryTimer);
        recoveryTimer = setTimeout(() => scheduleRescan(0), 1500);
      }
    }, delay);
  };

  const snapshotTree = () => {
    const snapshot = new Map<string, string>();
    const pending = [absoluteRoot];
    while (pending.length) {
      const directory = pending.pop();
      if (!directory) continue;
      let entries;
      try { entries = readdirSync(directory, { withFileTypes: true }); }
      catch { continue; }
      for (const entry of entries) {
        const absolute = path.join(directory, entry.name);
        const relative = path.relative(absoluteRoot, absolute);
        if (ignoredWatchPath(relative)) continue;
        let stats;
        try { stats = statSync(absolute); }
        catch { continue; }
        if (entry.isDirectory()) pending.push(absolute);
        else snapshot.set(relative, `${stats.mtimeMs}:${stats.ctimeMs}:${stats.size}:${stats.ino}`);
      }
    }
    return snapshot;
  };

  const enablePolling = (reason: string) => {
    if (stopping || polling) return;
    polling = true;
    closeWatchers(watchers);
    write(`[watch] filesystem watcher limit reached (${reason}); using a one second repository scan.`);
    previousSnapshot = snapshotTree();
    const poll = () => {
      if (stopping) return;
      const next = snapshotTree();
      for (const [file, value] of next) if (previousSnapshot.get(file) !== value) queue.change(file);
      for (const file of previousSnapshot.keys()) if (!next.has(file)) queue.change(file);
      previousSnapshot = next;
      pollingTimer = setTimeout(poll, 1000);
    };
    pollingTimer = setTimeout(poll, 1000);
  };

  const onChange = (directory: string, eventType: string, filename: string | null) => {
    if (stopping) return;
    const target = filename === null ? directory : path.join(directory, String(filename));
    const relative = path.relative(absoluteRoot, target);
    if (relative && ignoredWatchPath(relative)) return;
    if (filename === null || eventType === "rename") scheduleRescan();
    queue.change(relative || ".");
  };

  function rebuildWatchers() {
    if (stopping || polling) return;
    closeWatchers(watchers);
    const pending = [absoluteRoot];
    while (pending.length) {
      const directory = pending.pop();
      if (!directory) continue;
      if (watchers.has(directory)) continue;
      let watcher;
      try {
        watcher = watchDirectory(directory, { persistent: true, encoding: "utf8" }, (eventType, filename) =>
          onChange(directory, eventType, filename));
        watcher.on("error", (error) => {
          if (stopping) return;
          write(`[watch] watcher error in ${path.relative(absoluteRoot, directory) || "."}: ${message(error)}; recovering.`);
          enablePolling(error instanceof Error && "code" in error ? String(error.code) : message(error));
        });
        watchers.set(directory, watcher);
      } catch (error) {
        write(`[watch] cannot watch ${path.relative(absoluteRoot, directory) || "."}: ${message(error)}; recovering.`);
        enablePolling(error instanceof Error && "code" in error ? String(error.code) : message(error));
        return;
      }

      let entries;
      try { entries = readdirSync(directory, { withFileTypes: true }); }
      catch (error) {
        write(`[watch] cannot scan ${path.relative(absoluteRoot, directory) || "."}: ${message(error)}; recovering.`);
        clearTimeout(recoveryTimer);
        recoveryTimer = setTimeout(() => scheduleRescan(0), 1500);
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory() || ignoredSegments.has(entry.name)) continue;
        pending.push(path.join(directory, entry.name));
      }
    }
  }

  const { promise: stopped, resolve: resolveStop } = Promise.withResolvers<WatchResult>();
  const stop = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    write(`[watch] stopping (${signal}).`);
    queue.stop();
    clearTimeout(rescanTimer);
    clearTimeout(recoveryTimer);
    clearTimeout(pollingTimer);
    closeWatchers(watchers);
    activeWorker?.kill(signal);
    void activeWorkerDone.finally(() => resolveStop({ ok: true, command: "watch", diagnostics: [], errors: [] }));
  };
  const handleSignal = (signal: NodeJS.Signals) => stop(signal);
  const handleAbort = () => stop("SIGTERM");
  process.once("SIGINT", handleSignal);
  process.once("SIGTERM", handleSignal);
  signal?.addEventListener("abort", handleAbort, { once: true });
  if (signal?.aborted) handleAbort();

  write(`[watch] watching ${absoluteRoot}${watchCheck ? "; check enabled" : ""}. Press Ctrl+C to stop.`);
  try {
    rebuildWatchers();
    queue.start();
    return await stopped;
  } finally {
    process.removeListener("SIGINT", handleSignal);
    process.removeListener("SIGTERM", handleSignal);
    signal?.removeEventListener("abort", handleAbort);
    closeWatchers(watchers);
    queue.stop();
    clearTimeout(rescanTimer);
    clearTimeout(recoveryTimer);
  }
}

function contextFailure(context: unknown) {
  if (context && typeof context === "object" && "errors" in context && Array.isArray(context.errors)) {
    const first: unknown = context.errors[0];
    if (first && typeof first === "object" && "message" in first && typeof first.message === "string") return first.message;
  }
  return "Context refresh failed.";
}

async function runWatchWorker() {
  const root = process.argv[3];
  const runCheck = process.argv.includes("--check");
  if (!root) throw new Error("Watch worker requires a repository root.");

  const supervisor = process.connected ? createSupervisor() : undefined;
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("disconnect", stop);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const { analyzeRepository, getAgentContext } = await import("@monoatlas/analyzer");
    const ready = (status: string) => console.log(`[watch] context index refreshed (${status}).`);
    const context = await getAgentContext({ root, target: ".", requireIndex: true,
      warmAnalysis: runCheck ? undefined : {
        signal: controller.signal, onContextReady: ready,
        onComplete(published) {
          if (!controller.signal.aborted) console.log(published ? "[watch] dependency graph and type consumers ready."
            : "[watch] analysis index unavailable or stale. The next check will refresh it.");
        },
      } });
    if (context.status === "error") throw new Error(contextFailure(context));
    if (runCheck) ready(context.status);

    if (runCheck && !controller.signal.aborted) {
      const result = await analyzeRepository({ root, command: "check", signal: controller.signal, supervisor });
      const resources = result.performance?.resources;
      if (resources) console.log(`[watch] check used a pool of up to ${resources.capacity} workers (${resources.memoryBudgetMb} MiB budget).`);
      if (result.freshness?.status === "stale") console.log("[watch] inputs changed during check. Results discarded.");
      else if (result.errors.length) console.error(`[watch] check failed: ${result.errors[0].message}`);
      else console.log(`[watch] check ${result.ok ? "passed" : "reported findings"}.`);
      if (!result.ok) process.exitCode = 1;
    }
  } catch (error) {
    if (controller.signal.aborted) process.exitCode = 130;
    else {
      console.error(`[watch] refresh failed: ${message(error)}`);
      process.exitCode = 1;
    }
  } finally {
    supervisor?.close();
    process.off("disconnect", stop);
    if (process.connected) process.disconnect?.();
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

if (process.argv[2] === "--monoatlas-watch-worker") await runWatchWorker();
