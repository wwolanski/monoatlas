import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { type FSWatcher, watch as watchDirectory, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadConfig } from "@monoatlas/analyzer/config";
import { observeRepositorySelection } from "@monoatlas/analyzer/workspace";

import { createWatchQueue } from "#cli/commands/watch-queue.js";
import { createSupervisor, relayWatchSupervisor } from "#cli/run-supervisor.js";
import type { WorkerSupervisor } from "#cli/run-supervisor.types.js";


const ignoredSegments = new Set([".git", ".codegraph", "node_modules", ".monoatlas-cache"]);
const workerPath = fileURLToPath(import.meta.url);

export function ignoredWatchPath(relativePath: string): boolean {
  const segments = relativePath.split(/[\\/]+/);
  return segments.some((segment) => ignoredSegments.has(segment)) ||
    segments.some((segment, index) => segment === ".monoatlas" && segments[index + 1] === ".cache");
}

export function watchSelectionChanged(previous: { digest: string; summary: { membershipDigest: string } },
  next: { digest: string; summary: { membershipDigest: string } }, previousPolicy: string, nextPolicy: string): boolean {
  return previous.digest !== next.digest || previous.summary.membershipDigest !== next.summary.membershipDigest || previousPolicy !== nextPolicy;
}

export function ruleWatchDirectories(root: string, repositoryRoot: string, ruleFiles: readonly string[]): string[] {
  const observedRoot = path.resolve(root);
  const gitRoot = path.resolve(repositoryRoot);
  const directories = new Set<string>();
  const relativeRoot = path.relative(gitRoot, observedRoot);
  if (relativeRoot === "" || (relativeRoot !== ".." && !relativeRoot.startsWith(`..${path.sep}`) && !path.isAbsolute(relativeRoot))) {
    let cursor = gitRoot;
    directories.add(cursor);
    for (const part of relativeRoot.split(path.sep).filter(Boolean)) {
      cursor = path.join(cursor, part);
      directories.add(cursor);
    }
  } else directories.add(observedRoot);
  for (const file of ruleFiles) directories.add(path.dirname(path.resolve(file)));
  return [...directories].sort();
}

function closeWatchers(watchers: Map<string, FSWatcher>) {
  for (const watcher of watchers.values()) watcher.close();
  watchers.clear();
}

function cleanupWatch(signal: AbortSignal | undefined, handleSignal: (signal: NodeJS.Signals) => void, handleAbort: () => void,
  watchers: Map<string, FSWatcher>, queue: ReturnType<typeof createWatchQueue>, timers: readonly (NodeJS.Timeout | undefined)[]) {
  process.removeListener("SIGINT", handleSignal);
  process.removeListener("SIGTERM", handleSignal);
  signal?.removeEventListener("abort", handleAbort);
  closeWatchers(watchers);
  queue.stop();
  for (const timer of timers) clearTimeout(timer);
}

type WatcherRebuildOptions = {
  root: string;
  watchers: Map<string, FSWatcher>;
  indexPaths: readonly string[];
  ruleDirectories: readonly string[];
  isStopping: () => boolean;
  isPolling: () => boolean;
  onChange: (directory: string, eventType: string, filename: string | null) => void;
  scheduleRescan: (delay?: number) => void;
  enablePolling: (reason: string) => void;
  retryScan: () => void;
  write: Write;
};

function rebuildDirectoryWatchers(options: WatcherRebuildOptions) {
  const { root, watchers, indexPaths, ruleDirectories, isStopping, isPolling, onChange, enablePolling, retryScan, write } = options;
  if (isStopping() || isPolling()) return;
  closeWatchers(watchers);
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    if (!directory || watchers.has(directory)) continue;
    let watcher;
    try {
      watcher = watchDirectory(directory, { persistent: true, encoding: "utf8" }, (eventType, filename) => onChange(directory, eventType, filename));
      watcher.on("error", (error) => {
        if (isStopping()) return;
        write(`[watch] watcher error in ${path.relative(root, directory) || "."}: ${message(error)}; recovering.`);
        enablePolling(error instanceof Error && "code" in error ? String(error.code) : message(error));
      });
      watchers.set(directory, watcher);
    } catch (error) {
      write(`[watch] cannot watch ${path.relative(root, directory) || "."}: ${message(error)}; recovering.`);
      enablePolling(error instanceof Error && "code" in error ? String(error.code) : message(error));
      return;
    }
    let entries;
    try { entries = readdirSync(directory, { withFileTypes: true }); }
    catch (error) {
      write(`[watch] cannot scan ${path.relative(root, directory) || "."}: ${message(error)}; recovering.`);
      retryScan();
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const absolute = path.join(directory, entry.name);
      if (!ignoredWatchPath(path.relative(root, absolute).split(path.sep).join("/"))) pending.push(absolute);
    }
  }
  watchIndexDirectories(indexPaths, options);
  watchExtraDirectories(ruleDirectories, options);
}

function watchIndexDirectories(indexPaths: readonly string[], options: WatcherRebuildOptions) {
  const { watchers, isStopping, scheduleRescan, enablePolling, write } = options;
  for (const indexPath of indexPaths) {
    const directory = path.dirname(indexPath);
    if (watchers.has(directory)) continue;
    try {
      const watcher = watchDirectory(directory, { persistent: true, encoding: "utf8" }, (_eventType, filename) => {
        if (isStopping() || (filename !== null && String(filename) !== path.basename(indexPath))) return;
        scheduleRescan(0);
      });
      watcher.on("error", (error) => {
        if (isStopping()) return;
        write(`[watch] Git index watcher error in ${directory}: ${message(error)}; recovering.`);
        enablePolling(error instanceof Error && "code" in error ? String(error.code) : message(error));
      });
      watchers.set(directory, watcher);
    } catch (error) {
      write(`[watch] cannot watch Git index directory ${directory}: ${message(error)}; recovering.`);
      enablePolling(error instanceof Error && "code" in error ? String(error.code) : message(error));
      return;
    }
  }
}

function watchExtraDirectories(directories: readonly string[], options: WatcherRebuildOptions) {
  const { watchers, isStopping, onChange, enablePolling, write } = options;
  for (const directory of directories) {
    if (watchers.has(directory)) continue;
    try {
      const watcher = watchDirectory(directory, { persistent: true, encoding: "utf8" }, (eventType, filename) => {
        if (!isStopping()) onChange(directory, eventType, filename);
      });
      watcher.on("error", (error) => {
        if (isStopping()) return;
        write(`[watch] ignore-rule watcher error in ${directory}: ${message(error)}; recovering.`);
        enablePolling(error instanceof Error && "code" in error ? String(error.code) : message(error));
      });
      watchers.set(directory, watcher);
    } catch (error) {
      write(`[watch] cannot watch ignore-rule directory ${directory}: ${message(error)}; recovering.`);
      enablePolling(error instanceof Error && "code" in error ? String(error.code) : message(error));
      return;
    }
  }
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

function loadWatchSelection(root: string) {
  let config: { tooling?: { respectGitignore?: boolean; ignores?: readonly string[] } } | undefined;
  let configurationError: string | undefined;
  try { config = loadConfig(root); }
  catch (error) { configurationError = message(error); }
  // Omission keeps the historical default: repository ignore rules apply.
  const respectGitignore = config?.tooling?.respectGitignore ?? true;
  const ignores = config?.tooling?.ignores ?? [];
  const rootResult = spawnSync("git", ["-C", root, "rev-parse", "--show-toplevel"], { encoding: "utf8", windowsHide: true });
  const gitRoot = rootResult.status === 0 ? path.resolve(rootResult.stdout.trim()) : root;
  const observation = observeRepositorySelection(root, { respectGitignore, ignores });
  return {
    observation,
    policy: JSON.stringify({ respectGitignore, ignores, configurationError }),
    ruleDirectories: ruleWatchDirectories(root, gitRoot, observation.ruleFiles),
    ...(configurationError ? { configurationError } : {}),
  };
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
  const initialSelection = loadWatchSelection(absoluteRoot);
  let selection = initialSelection.observation;
  let selectionPolicy = initialSelection.policy;
  let ruleDirectories = initialSelection.ruleDirectories;
  let selectionConfigurationError = initialSelection.configurationError;
  const reportedSelectionLimitations = new Set<string>();
  const reportSelectionLimitations = () => {
    if (selectionConfigurationError && !reportedSelectionLimitations.has(`config:${selectionConfigurationError}`)) {
      reportedSelectionLimitations.add(`config:${selectionConfigurationError}`);
      write(`[watch] configuration could not be read for selection; using repository default: ${selectionConfigurationError}`);
    }
    for (const limitation of selection.limitations) {
      if (reportedSelectionLimitations.has(limitation)) continue;
      reportedSelectionLimitations.add(limitation);
      write(`[watch] repository selection limitation: ${limitation}`);
    }
    if (selection.status === "unavailable" && selection.limitations.length === 0 && !reportedSelectionLimitations.has("status:unavailable")) {
      reportedSelectionLimitations.add("status:unavailable");
      write("[watch] repository selection is unavailable; using conservative filesystem observation.");
    }
  };
  reportSelectionLimitations();
  const watchers = new Map<string, FSWatcher>();
  let stopping = false;
  let rescanTimer: NodeJS.Timeout | undefined;
  let recoveryTimer: NodeJS.Timeout | undefined;
  let pollingTimer: NodeJS.Timeout | undefined;
  let selectionTimer: NodeJS.Timeout | undefined;
  let selectionFailure = "";
  let activeWorker: ChildProcess | null;
  let activeWorkerDone: Promise<number> = Promise.resolve(0);
  let polling = false;
  let previousSnapshot = new Map<string, string>();

  const normalized = (absolute: string) => path.relative(absoluteRoot, absolute).split(path.sep).join("/");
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
      try {
        refreshSelection(".");
        rebuildWatchers();
      }
      catch (error) {
        write(`[watch] directory scan failed; retrying: ${message(error)}`);
        clearTimeout(recoveryTimer);
        recoveryTimer = setTimeout(() => scheduleRescan(0), 1500);
      }
    }, delay);
  };

  const refreshSelection = (reason: string) => {
    try {
      const loaded = loadWatchSelection(absoluteRoot);
      const next = loaded.observation;
      const digestChanged = watchSelectionChanged(selection, next, selectionPolicy, loaded.policy);
      const topologyChanged = JSON.stringify([loaded.ruleDirectories, next.indexPaths]) !== JSON.stringify([ruleDirectories, selection.indexPaths]);
      selection = next;
      selectionPolicy = loaded.policy;
      ruleDirectories = loaded.ruleDirectories;
      selectionConfigurationError = loaded.configurationError;
      selectionFailure = "";
      reportSelectionLimitations();
      if (digestChanged) queue.change(reason);
      return topologyChanged;
    } catch (error) {
      const description = message(error);
      if (!selectionFailure) queue.change(reason);
      if (selectionFailure !== description) write(`[watch] selection refresh failed; retaining conservative observation: ${description}`);
      selectionFailure = description;
      return false;
    }
  };
  const pollSelection = () => {
    if (stopping || polling) return;
    if (refreshSelection(".")) scheduleRescan(0);
    selectionTimer = setTimeout(pollSelection, 2000);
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
        if (entry.isDirectory()) {
          pending.push(absolute);
        } else snapshot.set(relative, `${stats.mtimeMs}:${stats.ctimeMs}:${stats.size}:${stats.ino}`);
      }
    }
    snapshot.set("\0selection", selection.digest);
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
      refreshSelection(".");
      const next = snapshotTree();
      for (const [file, value] of next) if (file !== "\0selection" && previousSnapshot.get(file) !== value) queue.change(file);
      for (const file of previousSnapshot.keys()) if (file !== "\0selection" && !next.has(file)) queue.change(file);
      previousSnapshot = next;
      pollingTimer = setTimeout(poll, 1000);
    };
    pollingTimer = setTimeout(poll, 1000);
  };

  const onChange = (directory: string, eventType: string, filename: string | null) => {
    if (stopping) return;
    const target = filename === null ? directory : path.join(directory, String(filename));
    const relative = normalized(target);
    if (filename === null) {
      scheduleRescan();
      queue.change(".");
      return;
    }
    if (selection.indexPaths.includes(path.resolve(target))) {
      scheduleRescan();
      return;
    }
    if (ignoredWatchPath(relative)) {
      if (path.basename(target) === ".git") scheduleRescan();
      return;
    }
    if (path.basename(target) === ".gitignore") {
      scheduleRescan();
      queue.change(relative || ".gitignore");
      return;
    }
    if (eventType === "rename") {
      scheduleRescan();
    }
    queue.change(relative || ".");
  };

  const rebuildWatchers = () => rebuildDirectoryWatchers({ root: absoluteRoot, watchers, indexPaths: selection.indexPaths,
    ruleDirectories, isStopping: () => stopping, isPolling: () => polling, onChange,
    scheduleRescan, enablePolling, retryScan: () => {
      clearTimeout(recoveryTimer);
      recoveryTimer = setTimeout(() => scheduleRescan(0), 1500);
    }, write });

  const { promise: stopped, resolve: resolveStop } = Promise.withResolvers<WatchResult>();
  const stop = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    write(`[watch] stopping (${signal}).`);
    queue.stop();
    clearTimeout(rescanTimer);
    clearTimeout(recoveryTimer);
    clearTimeout(pollingTimer);
    clearTimeout(selectionTimer);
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
    selectionTimer = setTimeout(pollSelection, 2000);
    return await stopped;
  } finally {
    cleanupWatch(signal, handleSignal, handleAbort, watchers, queue, [rescanTimer, recoveryTimer, pollingTimer, selectionTimer]);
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
