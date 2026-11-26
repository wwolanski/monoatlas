import { fork, spawn } from "node:child_process";
import { performance as clock } from "node:perf_hooks";
import process from "node:process";
import { fileURLToPath } from "node:url";

const DEFAULT_EXECUTION = Object.freeze({
  concurrency: 1,
  memoryBudgetMb: 2048,
  workerMemoryMb: 1024,
  timeoutMs: 120_000,
});
const MAX_CAPTURE_BYTES = 32 * 1024;
const MAX_ERROR_LENGTH = 4 * 1024;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const PROCESS_GROUP_TERM_GRACE_MS = 100;
const PROCESS_GROUP_KILL_GRACE_MS = 50;
const WINDOWS_TASKKILL_TIMEOUT_MS = 5_000;
const PROVIDER_IDS = new Set(["tools", "clients", "servers", "system", "typecheck-project"]);
const EXECUTION_KEYS = new Set(Object.keys(DEFAULT_EXECUTION));
const EVAL_PRINT_FLAGS = new Set(["--eval", "-e", "--print", "-p", "-pe", "-ep"]);
const CONTEXT_KEYS_TO_OMIT = new Set(["signal", "write", "writeOutput", "resolverContext"]);
const DEFAULT_WORKER_URL = fileURLToPath(new URL("../../composition/workspace-provider-worker.js", import.meta.url));

/**
 * Run workspace providers in isolated Node processes with a bounded worker pool.
 * Memory reservations bound the number of V8 heaps; they do not bound aggregate
 * RSS from workers, native allocations, or their descendants.
 *
 * `workerURL` is an internal test seam for exercising process failure paths.
 */
export async function runWorkspaceProviderPool({ tasks: suppliedTasks, execution = {}, signal, workerURL = DEFAULT_WORKER_URL } = {}) {
  if (!Array.isArray(suppliedTasks)) throw new TypeError("Provider pool tasks must be an array.");
  const settings = executionSettings(execution);
  if (signal !== undefined && (!signal || typeof signal.addEventListener !== "function" || typeof signal.removeEventListener !== "function" || typeof signal.aborted !== "boolean")) {
    throw new TypeError("Provider pool signal must be an AbortSignal.");
  }
  if (typeof workerURL !== "string" && !(workerURL instanceof URL)) {
    throw new TypeError("Provider worker URL must be a file path or URL.");
  }

  // Validate task shapes before starting children; copy heavy contexts only as slots open.
  const prepared = suppliedTasks.map((task, index) => {
    if (!task || typeof task !== "object" || !PROVIDER_IDS.has(task.id)) {
      throw new TypeError(`Provider pool task ${index} has an unsupported id.`);
    }
    const context = task.context ?? {};
    if (!context || typeof context !== "object" || Array.isArray(context)) {
      throw new TypeError(`Provider pool task ${index} context must be an object.`);
    }
    return { id: task.id, context };
  });
  suppliedTasks = undefined;
  if (!prepared.length) return [];

  const limit = Math.min(settings.concurrency, Math.floor(settings.memoryBudgetMb / settings.workerMemoryMb));
  const results = new Array(prepared.length);

  return new Promise((resolve) => {
    let nextIndex = 0;
    let completedCount = 0;
    let aborted = Boolean(signal?.aborted);
    const active = new Map();

    const finish = (index, result, schedule = true) => {
      if (results[index]) return;
      results[index] = result;
      completedCount += 1;
      if (completedCount === prepared.length) {
        signal?.removeEventListener("abort", onAbort);
        resolve(results);
        return;
      }
      if (schedule) pump();
    };

    const cancelQueued = () => {
      while (nextIndex < prepared.length) {
        const index = nextIndex++;
        const task = prepared[index];
        prepared[index] = undefined;
        finish(index, cancelledResult(task.id), false);
      }
    };

    const onAbort = () => {
      aborted = true;
      cancelQueued();
      for (const handle of active.values()) handle.cancel("PROVIDER_CANCELLED", "Provider analysis was cancelled.");
    };

    function pump() {
      if (aborted) {
        cancelQueued();
        return;
      }
      while (active.size < limit && nextIndex < prepared.length) {
        const index = nextIndex++;
        const task = prepared[index];
        prepared[index] = undefined;
        const handle = startWorker({ task, settings, workerURL, signal });
        active.set(index, handle);
        handle.promise.then((result) => {
          active.delete(index);
          finish(index, result);
        });
      }
    }

    signal?.addEventListener("abort", onAbort, { once: true });
    if (aborted) onAbort();
    else pump();
  });
}

function executionSettings(execution) {
  if (!execution || typeof execution !== "object" || Array.isArray(execution)) {
    throw new TypeError("Provider execution settings must be an object.");
  }
  const unknownKeys = Object.keys(execution).filter((key) => !EXECUTION_KEYS.has(key));
  if (unknownKeys.length) throw new TypeError(`Unknown provider execution setting(s): ${unknownKeys.join(", ")}.`);
  const settings = {};
  for (const key of Object.keys(DEFAULT_EXECUTION)) {
    const value = execution[key] === undefined ? DEFAULT_EXECUTION[key] : execution[key];
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new TypeError(`Provider execution ${key} must be a positive integer.`);
    }
    settings[key] = value;
  }
  if (settings.timeoutMs > MAX_TIMER_DELAY_MS) {
    throw new RangeError(`Provider execution timeoutMs must not exceed ${MAX_TIMER_DELAY_MS} ms.`);
  }
  if (settings.workerMemoryMb > settings.memoryBudgetMb) {
    throw new RangeError("Provider memory budget cannot support one provider worker.");
  }
  return settings;
}

function startWorker({ task, settings, workerURL, signal }) {
  const startedAt = clock.now();
  let context;
  try {
    context = stripFunctions(providerContext(task.context));
  } catch (error) {
    return completedHandle(task.id, workerErrorResult(task.id, "PROVIDER_CONTEXT", errorMessage(error), startedAt));
  }
  let child;
  try {
    child = fork(workerURL, [], {
      cwd: process.cwd(),
      detached: process.platform !== "win32",
      env: workerEnvironment(settings.workerMemoryMb),
      execArgv: workerExecArgv(settings.workerMemoryMb),
      serialization: "advanced",
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      windowsHide: true,
    });
  } catch (error) {
    return completedHandle(task.id, workerErrorResult(task.id, "WORKER_START", errorMessage(error), startedAt));
  }

  const stdout = captureStream(child.stdout);
  const stderr = captureStream(child.stderr);
  let response;
  let forcedError;
  let exitInfo;
  let closeInfo;
  let cleanupPromise;
  let finalized = false;
  let timeout;
  let resolveTask;

  const promise = new Promise((resolve) => { resolveTask = resolve; });
  const cleanupTree = () => {
    if (!cleanupPromise) {
      cleanupPromise = terminateProcessTree(child).catch((error) => {
        forcedError = { code: "PROVIDER_CLEANUP", message: `Provider process cleanup failed: ${errorMessage(error)}` };
        try { child.kill("SIGKILL"); } catch { /* The worker may already have exited. */ }
      });
    }
    return cleanupPromise;
  };
  const requestFailure = (code, message) => {
    if (!response && !forcedError) forcedError = { code, message };
    void cleanupTree();
  };

  const finalize = async () => {
    if (finalized || !closeInfo) return;
    finalized = true;
    clearTimeout(timeout);
    signal?.removeEventListener("abort", onAbort);
    await cleanupTree();

    const durationMs = Math.max(0, clock.now() - startedAt);
    let result;
    if (forcedError) {
      result = workerErrorResult(task.id, forcedError.code, forcedError.message, startedAt, durationMs, stdout.text(), stderr.text());
    } else if (response?.ok === true) {
      result = {
        id: task.id,
        output: response.output,
        performance: { name: task.id, startedAtMs: startedAt, durationMs, ...(response.performance ?? {}) },
      };
      result.performance.durationMs = durationMs;
    } else if (response?.ok === false) {
      const detail = response.error ?? {};
      result = workerErrorResult(task.id, detail.code ?? "PROVIDER_ERROR", detail.message ?? "Provider analysis failed.", startedAt,
        durationMs, stdout.text(), stderr.text(), response.performance);
    } else {
      const captured = `${stdout.text()}\n${stderr.text()}`;
      const outOfMemory = /heap out of memory|allocation failed|out of memory|ERR_WORKER_OUT_OF_MEMORY/i.test(captured);
      const code = outOfMemory ? "PROVIDER_WORKER_OOM" : "PROVIDER_WORKER_CRASH";
      const exit = exitInfo ? ` (exit ${exitInfo.code ?? exitInfo.signal ?? "unknown"})` : "";
      result = workerErrorResult(task.id, code, `Provider worker exited without a result${exit}.`, startedAt, durationMs,
        stdout.text(), stderr.text());
    }
    resolveTask(result);
  };

  const onAbort = () => requestFailure("PROVIDER_CANCELLED", "Provider analysis was cancelled.");

  child.on("message", (message) => {
    if (response || forcedError) return;
    response = message;
    // The result is already in the parent. Stop the whole worker group so stray
    // descendants cannot outlive a completed provider.
    void cleanupTree();
  });
  child.on("error", (error) => {
    if (!child.pid) requestFailure("PROVIDER_WORKER_START", errorMessage(error));
    else requestFailure("PROVIDER_WORKER_CRASH", errorMessage(error));
  });
  child.on("exit", (code, exitSignal) => {
    exitInfo = { code, signal: exitSignal };
    void cleanupTree();
  });
  child.on("close", (code, exitSignal) => {
    closeInfo = { code, signal: exitSignal };
    void finalize();
  });

  timeout = setTimeout(() => requestFailure("PROVIDER_TIMEOUT", `Provider analysis exceeded ${settings.timeoutMs} ms.`), settings.timeoutMs);
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) onAbort();

  if (!forcedError) {
    try {
      child.send({ type: "run", id: task.id, context, workerMemoryMb: settings.workerMemoryMb }, (error) => {
        if (error) requestFailure("PROVIDER_WORKER_START", errorMessage(error));
      });
    } catch (error) {
      requestFailure("PROVIDER_WORKER_START", errorMessage(error));
    }
  }

  return {
    promise,
    cancel(code, message) {
      // A received response means the provider work itself completed; cleanup
      // may still be in progress, but cancellation should retain that result.
      if (!response) requestFailure(code, message);
    },
  };
}

function completedHandle(id, result) {
  return { promise: Promise.resolve(result), cancel() {} };
}

function workerErrorResult(id, code, message, startedAt, durationMs = null, stdout = "", stderr = "", workerPerformance) {
  const elapsed = durationMs ?? Math.max(0, clock.now() - startedAt);
  const details = [message, stdout && `stdout: ${stdout}`, stderr && `stderr: ${stderr}`].filter(Boolean).join("\n");
  return {
    id,
    error: { code, message: truncate(details, MAX_ERROR_LENGTH) },
    performance: {
      name: id,
      startedAtMs: startedAt,
      durationMs: elapsed,
      cpuUserMicros: workerPerformance?.cpuUserMicros ?? null,
      cpuSystemMicros: workerPerformance?.cpuSystemMicros ?? null,
      maxRssKiB: workerPerformance?.maxRssKiB ?? null,
    },
  };
}

function cancelledResult(id) {
  return {
    id,
    error: { code: "PROVIDER_CANCELLED", message: "Provider analysis was cancelled before it started." },
    performance: { name: id, durationMs: 0, cpuUserMicros: null, cpuSystemMicros: null, maxRssKiB: null },
  };
}

function providerContext(context) {
  const copy = {};
  for (const [key, value] of Object.entries(context)) {
    if (!CONTEXT_KEYS_TO_OMIT.has(key)) copy[key] = value;
  }
  return copy;
}

function captureStream(stream) {
  const chunks = [];
  let size = 0;
  let truncated = false;
  stream?.on("data", (chunk) => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const remaining = MAX_CAPTURE_BYTES - size;
    if (remaining > 0) {
      const kept = buffer.subarray(0, remaining);
      chunks.push(kept);
      size += kept.length;
    }
    if (buffer.length > remaining) truncated = true;
  });
  return {
    text() {
      const value = Buffer.concat(chunks, size).toString("utf8");
      return truncated ? `${value}\n[output truncated]` : value;
    },
  };
}

function workerEnvironment(workerMemoryMb) {
  return {
    ...process.env,
    NODE_OPTIONS: cappedNodeOptions(process.env.NODE_OPTIONS ?? "", workerMemoryMb),
  };
}

function workerExecArgv(workerMemoryMb) {
  const args = [];
  for (let index = 0; index < process.execArgv.length; index += 1) {
    const arg = process.execArgv[index];
    if (EVAL_PRINT_FLAGS.has(arg)) {
      if (index + 1 < process.execArgv.length && !isEvalPrintFlag(process.execArgv[index + 1])) index += 1;
      continue;
    }
    if (isInlineEvalPrintFlag(arg)) {
      continue;
    }
    if (arg === "--max-old-space-size") {
      index += 1;
      continue;
    }
    if (arg.startsWith("--max-old-space-size=") || arg === "--input-type" || arg.startsWith("--input-type=")) {
      if (arg === "--input-type") index += 1;
      continue;
    }
    args.push(arg);
  }
  args.push(`--max-old-space-size=${workerMemoryMb}`);
  return args;
}

function isEvalPrintFlag(arg) {
  return EVAL_PRINT_FLAGS.has(arg) || isInlineEvalPrintFlag(arg);
}

function isInlineEvalPrintFlag(arg) {
  return arg.startsWith("--eval=") || arg.startsWith("--print=") || arg.startsWith("-e=") ||
    arg.startsWith("-p=") || arg.startsWith("-pe=") || arg.startsWith("-ep=");
}

function cappedNodeOptions(existing, workerMemoryMb) {
  const tokens = splitNodeOptions(existing);
  const kept = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "--max-old-space-size") {
      index += 1;
      continue;
    }
    if (!token.startsWith("--max-old-space-size=")) kept.push(token);
  }
  kept.push(`--max-old-space-size=${workerMemoryMb}`);
  return kept.map(quoteNodeOption).join(" ");
}

function splitNodeOptions(value) {
  const tokens = [];
  let token = "";
  let quote = null;
  let escaped = false;
  for (const character of value) {
    if (escaped) {
      token += character;
      escaped = false;
    } else if (character === "\\" && quote !== "'") {
      escaped = true;
    } else if (quote) {
      if (character === quote) quote = null;
      else token += character;
    } else if (character === "'" || character === '"') {
      quote = character;
    } else if (/\s/.test(character)) {
      if (token) tokens.push(token);
      token = "";
    } else {
      token += character;
    }
  }
  if (escaped) token += "\\";
  if (token) tokens.push(token);
  return tokens;
}

function quoteNodeOption(token) {
  if (/^[A-Za-z0-9_./:=,+-]+$/.test(token)) return token;
  return `"${token.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function stripFunctions(value, seen = new WeakMap()) {
  if (typeof value === "function") return undefined;
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return seen.get(value);

  if (Buffer.isBuffer(value)) return Buffer.from(value);
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value instanceof ArrayBuffer) return value.slice(0);
  if (ArrayBuffer.isView(value)) {
    const buffer = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
    if (value instanceof DataView) return new DataView(buffer);
    return new value.constructor(buffer, 0, value.length);
  }

  if (value instanceof Map) {
    const copy = new Map();
    seen.set(value, copy);
    for (const [key, item] of value) {
      const safeKey = stripFunctions(key, seen);
      const safeValue = stripFunctions(item, seen);
      if (typeof safeKey !== "function" && typeof safeValue !== "function") copy.set(safeKey, safeValue);
    }
    return copy;
  }
  if (value instanceof Set) {
    const copy = new Set();
    seen.set(value, copy);
    for (const item of value) {
      const safeItem = stripFunctions(item, seen);
      if (typeof safeItem !== "function") copy.add(safeItem);
    }
    return copy;
  }

  const copy = Array.isArray(value) ? [] : {};
  seen.set(value, copy);
  if (Array.isArray(value)) {
    for (const item of value) copy.push(stripFunctions(item, seen));
    return copy;
  }
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "function") continue;
    copy[key] = stripFunctions(item, seen);
  }
  return copy;
}

async function terminateProcessTree(child) {
  if (process.platform === "win32") {
    if (!child.pid) return;
    await terminateWindowsTree(child.pid);
    try { child.kill("SIGKILL"); } catch { /* The process may already have exited. */ }
    return;
  }

  if (!child.pid) return;
  sendGroupSignal(child.pid, "SIGTERM");
  if (await waitForProcessGroupExit(child.pid, PROCESS_GROUP_TERM_GRACE_MS)) return;
  sendGroupSignal(child.pid, "SIGKILL");
  await waitForProcessGroupExit(child.pid, PROCESS_GROUP_KILL_GRACE_MS);
}

function sendGroupSignal(pid, signal) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if (error?.code !== "ESRCH") throw error;
    return false;
  }
}

async function waitForProcessGroupExit(pid, graceMs) {
  const deadline = clock.now() + graceMs;
  while (sendGroupSignal(pid, 0)) {
    const remaining = deadline - clock.now();
    if (remaining <= 0) return false;
    await delay(Math.min(10, remaining));
  }
  return true;
}

function terminateWindowsTree(pid) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let killer;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => {
      try { killer?.kill("SIGKILL"); } catch { /* taskkill may already have exited. */ }
      finish(new Error("taskkill did not finish before the cleanup deadline."));
    }, WINDOWS_TASKKILL_TIMEOUT_MS);
    try {
      killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      killer.once("error", (error) => finish(error));
      killer.once("close", (code) => code === 0 ? finish() : finish(new Error(`taskkill exited with status ${code}.`)));
    } catch (error) {
      finish(error);
    }
  });
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function truncate(value, limit) {
  const text = String(value ?? "");
  return text.length > limit ? `${text.slice(0, limit)}\n[message truncated]` : text;
}
