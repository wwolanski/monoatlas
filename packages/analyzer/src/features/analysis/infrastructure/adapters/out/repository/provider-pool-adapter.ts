import { fork, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { performance as clock } from "node:perf_hooks";
import process from "node:process";
import { isDeepStrictEqual } from "node:util";
import { serialize } from "node:v8";

import type { ProviderHandle, ProviderLaunch, ProviderReply } from "#src/features/analysis/application/ports/out/types/provider-launch-port.js";
import { identity, isProviderOutput, isProviderReply, isProviderRequest } from "#src/features/analysis/domain/provider-protocol.js";
import type { ProviderProtocolReply, ProviderRequest } from "#src/features/analysis/domain/provider-protocol.types.js";
import type { AnalysisOptions } from "#src/features/analysis/domain/run-options.types.js";

type Settings = Required<NonNullable<AnalysisOptions["execution"]>>;
interface WorkerOptions extends Partial<ProviderLaunch> {
  task: ProviderLaunch["task"];
  settings: Settings;
  workerURL: URL | string;
  supervisor?: AnalysisOptions["supervisor"];
}

const MAX_CAPTURE_BYTES = 32 * 1024;
const MAX_ERROR_LENGTH = 4 * 1024;
const PROCESS_GROUP_TERM_GRACE_MS = 100;
const WINDOWS_TASKKILL_TIMEOUT_MS = 5_000;
const EVAL_PRINT_FLAGS = new Set(["--eval", "-e", "--print", "-p", "-pe", "-ep"]);
const CONTEXT_KEYS_TO_OMIT = new Set(["signal", "write", "writeOutput", "resolverContext"]);

/** Launch exactly one leased task. A reply is provisional until cleanup succeeds. */
export function startWorker({
  task, settings, workerURL, signal, supervisor, runId = randomUUID(), workId = task.id,
  attempt = 1, inputDigest, timeoutMs = settings.timeoutMs, cold, deadlineMs, hostDeadlineMs = Infinity, cleanupTimeoutMs = 6000,
}: WorkerOptions): ProviderHandle {
  const startedAt = clock.now();
  const deadline = Math.min(hostDeadlineMs, deadlineMs ?? Infinity, startedAt + timeoutMs);
  const timeoutMessage = `Provider analysis exceeded ${timeoutMs} ms.`;
  const earlyFailure = (code: string, message: string) => completedHandle(workerErrorResult(task.id, code, message, startedAt));
  if (signal?.aborted) return completedHandle(cancelledResult(task.id));
  if (clock.now() >= deadline) return earlyFailure("PROVIDER_TIMEOUT", timeoutMessage);
  let request: ProviderRequest;
  try {
    const context = stripFunctions(providerContext(task.context ?? {})) as Record<string, unknown>;
    if (cold) context.cold = true;
    const digest = inputDigest ?? createHash("sha256").update(serialize(context)).digest("hex");
    request = {
      ...identity({ id: task.id as ProviderRequest["id"], runId, workId, attempt, inputDigest: digest }),
      type: "run", context, workerMemoryMb: settings.workerMemoryMb,
    };
  } catch (error) {
    return earlyFailure("PROVIDER_SERIALIZATION", errorMessage(error));
  }
  if (!isProviderRequest(request)) return earlyFailure("PROVIDER_PROTOCOL", "Invalid provider request.");
  if (signal?.aborted) return completedHandle(cancelledResult(task.id));
  if (clock.now() >= deadline) return earlyFailure("PROVIDER_TIMEOUT", timeoutMessage);
  let child: ChildProcess;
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
    return earlyFailure("PROVIDER_WORKER_START", errorMessage(error));
  }

  if (process.platform === "win32") supervisor = undefined;
  const receipt = Promise.withResolvers<ProviderReply>();
  const closed = Promise.withResolvers<void>();
  let settled = false;
  let dispatched = false;
  let registered = false;
  let reply: ProviderProtocolReply | undefined;
  let conflict = false;
  let disconnectTimer: NodeJS.Timeout | undefined;
  const overflow = () => fail("PROVIDER_OUTPUT_OVERFLOW", "Provider output exceeded the capture limit.");
  const stdout = captureStream(child.stdout, overflow);
  const stderr = captureStream(child.stderr, overflow);

  function settle(result: ProviderReply) {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    clearTimeout(disconnectTimer);
    signal?.removeEventListener("abort", cancel);
    receipt.resolve(result);
  }

  function fail(code: string, message: string, metrics?: ProviderProtocolReply["performance"]) {
    if (settled) return;
    if (clock.now() >= deadline) {
      code = "PROVIDER_TIMEOUT";
      message = timeoutMessage;
    }
    settle(workerErrorResult(task.id, code, message, startedAt, null, stdout.text(), stderr.text(), metrics));
  }

  function cancel() {
    fail("PROVIDER_CANCELLED", "Provider analysis was cancelled.");
  }

  child.on("message", (message) => {
    if (settled) {
      if (reply && !isDeepStrictEqual(reply, message)) conflict = true;
      return;
    }
    if (clock.now() >= deadline) return fail("PROVIDER_TIMEOUT", timeoutMessage);
    if (!dispatched || !isProviderReply(message, request) ||
        (message.ok && !isProviderOutput(task.id, request.context, message.output))) {
      return fail("PROVIDER_PROTOCOL", "Invalid or foreign provider reply.");
    }
    reply = message;
    if (!message.ok) return fail(message.error.code, message.error.message, message.performance);
    settle({
      id: task.id,
      output: message.output,
      performance: { ...message.performance, startedAtMs: startedAt, durationMs: clock.now() - startedAt },
    });
  });
  child.on("error", (error) => fail(child.pid ? "PROVIDER_WORKER_LOST" : "PROVIDER_WORKER_START", errorMessage(error)));
  child.once("disconnect", () => {
    // IPC also closes on process exit. Give the exit notification one short grace period.
    if (!settled) disconnectTimer = setTimeout(() => fail("PROVIDER_DISCONNECT", "Provider IPC disconnected."), 50);
  });
  child.once("exit", (code, exitSignal) => {
    const oom = /heap out of memory|allocation failed|out of memory|ERR_WORKER_OUT_OF_MEMORY/i.test(stdout.text() + stderr.text());
    const failure = oom ? "PROVIDER_WORKER_OOM" : exitSignal ? "PROVIDER_WORKER_LOST" : "PROVIDER_WORKER_CRASH";
    fail(failure, `Provider worker exited without a result (exit ${code ?? exitSignal ?? "unknown"}).`);
  });
  child.once("close", () => {
    fail("PROVIDER_WORKER_LOST", "Provider closed without an exit notification.");
    closed.resolve();
  });

  async function cleanupWorker() {
    const cleanupDeadline = Math.min(hostDeadlineMs, clock.now() + Math.min(6000, cleanupTimeoutMs));
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        Promise.all([terminateProcessTree(child, cleanupDeadline), closed.promise, dispatchFinished]),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Cleanup deadline exceeded.")), Math.max(0, cleanupDeadline - clock.now()));
        }),
      ]);
      if (clock.now() >= cleanupDeadline) throw new Error("Cleanup deadline exceeded.");
      if (registered && child.pid) supervisor?.retire(child.pid);
    } catch (error) {
      try { child.kill("SIGKILL"); } catch { /* The process may already be gone. */ }
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (child.connected) child.disconnect();
      child.unref();
      throw Object.assign(new Error(`Provider cleanup failed for PID ${child.pid}: ${errorMessage(error)}`), {
        code: "PROVIDER_CLEANUP", resourceId: String(child.pid),
      });
    } finally {
      clearTimeout(timer);
    }
    if (conflict) throw Object.assign(new Error("Conflicting replies for one provider attempt."), { code: "PROVIDER_PROTOCOL" });
  }

  const cleanup = receipt.promise.then(cleanupWorker);
  const timeout = setTimeout(() => fail("PROVIDER_TIMEOUT", timeoutMessage), Math.max(0, Math.ceil(deadline - clock.now())));
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) cancel();

  async function dispatch() {
    if (settled || !child.pid) return;
    try {
      if (supervisor) {
        await supervisor.register(child.pid);
        registered = true;
      }
    } catch (error) {
      return fail("PROVIDER_SUPERVISOR", errorMessage(error));
    }
    if (settled) return;
    if (signal?.aborted) return cancel();
    const remaining = Math.floor(deadline - clock.now());
    if (remaining <= 0) return fail("PROVIDER_TIMEOUT", timeoutMessage);
    request.context.timeoutMs = typeof request.context.timeoutMs === "number"
      ? Math.min(request.context.timeoutMs, remaining) : remaining;
    try {
      dispatched = true;
      child.send(request, (error) => {
        if (error) fail("PROVIDER_DISCONNECT", errorMessage(error));
      });
    } catch (error) {
      fail("PROVIDER_SERIALIZATION", errorMessage(error));
    }
  }

  const dispatchFinished = dispatch();
  return {
    promise: receipt.promise, cleanup, resourceId: child.pid ? String(child.pid) : undefined,
    cancel(code = "PROVIDER_CANCELLED", message = "Provider analysis was cancelled.") { fail(code, message); },
  };
}

function completedHandle(result: ProviderReply) {
  return { promise: Promise.resolve(result), cleanup: Promise.resolve(), cancel() {} };
}

function workerErrorResult(id: string, code: string, message: string, startedAt: number, durationMs: number | null = null, stdout = "", stderr = "", workerPerformance?: ProviderProtocolReply["performance"]) {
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

function cancelledResult(id: string) {
  return {
    id,
    error: { code: "PROVIDER_CANCELLED", message: "Provider analysis was cancelled before it started." },
    performance: { name: id, durationMs: 0, cpuUserMicros: null, cpuSystemMicros: null, maxRssKiB: null },
  };
}

function providerContext(context: object) {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context)) {
    if (!CONTEXT_KEYS_TO_OMIT.has(key)) copy[key] = value;
  }
  return copy;
}

function captureStream(stream: NodeJS.ReadableStream | null, overflow: () => void) {
  const chunks: Buffer[] = [];
  let size = 0;
  let truncated = false;
  stream?.on("data", (chunk: Buffer | string) => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const remaining = MAX_CAPTURE_BYTES - size;
    if (remaining > 0) {
      const kept = buffer.subarray(0, remaining);
      chunks.push(kept);
      size += kept.length;
    }
    if (buffer.length > remaining && !truncated) {
      truncated = true;
      overflow();
    }
  });
  return {
    text() {
      const value = Buffer.concat(chunks, size).toString("utf8");
      return truncated ? `${value}\n[output truncated]` : value;
    },
  };
}

function workerEnvironment(workerMemoryMb: number) {
  const environment = { ...process.env };
  delete environment.MONOATLAS_RUN_TRACE;
  return {
    ...environment,
    NODE_OPTIONS: cappedNodeOptions(process.env.NODE_OPTIONS ?? "", workerMemoryMb),
  };
}

function workerExecArgv(workerMemoryMb: number) {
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

function isEvalPrintFlag(arg: string) {
  return EVAL_PRINT_FLAGS.has(arg) || isInlineEvalPrintFlag(arg);
}

function isInlineEvalPrintFlag(arg: string) {
  return arg.startsWith("--eval=") || arg.startsWith("--print=") || arg.startsWith("-e=") ||
    arg.startsWith("-p=") || arg.startsWith("-pe=") || arg.startsWith("-ep=");
}

function cappedNodeOptions(existing: string, workerMemoryMb: number) {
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

function splitNodeOptions(value: string) {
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

function quoteNodeOption(token: string) {
  if (/^[A-Za-z0-9_./:=,+-]+$/.test(token)) return token;
  return `"${token.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function stripFunctions(value: unknown, seen = new WeakMap<object, unknown>()): unknown {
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
    const View = value.constructor as new (buffer: ArrayBufferLike) => ArrayBufferView;
    return new View(buffer);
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

  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    for (const item of value) copy.push(stripFunctions(item, seen));
    return copy;
  }
  const copy: Record<string, unknown> = {};
  seen.set(value, copy);
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "function") continue;
    copy[key] = stripFunctions(item, seen);
  }
  return copy;
}

async function terminateProcessTree(child: ChildProcess, deadline: number) {
  const remaining = () => Math.max(0, deadline - clock.now());
  if (process.platform === "win32") {
    if (!child.pid) return;
    await terminateWindowsTree(child.pid, Math.min(remaining(), WINDOWS_TASKKILL_TIMEOUT_MS));
    try { child.kill("SIGKILL"); } catch { /* The process may already have exited. */ }
    return;
  }

  if (!child.pid) return;
  sendGroupSignal(child.pid, "SIGTERM");
  if (await waitForProcessGroupExit(child.pid, Math.min(remaining(), PROCESS_GROUP_TERM_GRACE_MS))) return;
  sendGroupSignal(child.pid, "SIGKILL");
  // The host may take time to reap the group after SIGKILL. Use the existing cleanup deadline.
  if (!await waitForProcessGroupExit(child.pid, remaining())) {
    throw new Error("Process group remained after SIGKILL.");
  }
}

function sendGroupSignal(pid: number, signal: NodeJS.Signals | 0) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
    return false;
  }
}

async function waitForProcessGroupExit(pid: number, graceMs: number) {
  const deadline = clock.now() + graceMs;
  while (sendGroupSignal(pid, 0)) {
    const remaining = deadline - clock.now();
    if (remaining <= 0) return false;
    await delay(Math.min(10, remaining));
  }
  return true;
}

function terminateWindowsTree(pid: number, timeoutMs: number) {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let killer: ChildProcess | undefined;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error instanceof Error ? error : new Error(errorMessage(error)));
      else resolve();
    };
    const timer = setTimeout(() => {
      try { killer?.kill("SIGKILL"); } catch { /* taskkill may already have exited. */ }
      finish(new Error("taskkill did not finish before the cleanup deadline."));
    }, timeoutMs);
    try {
      killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      killer.once("error", (error) => finish(error));
      killer.once("close", (code) => code === 0 ? finish() : finish(new Error(`taskkill exited with status ${code}.`)));
    } catch (error) {
      finish(error);
    }
  });
}

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function truncate(text: string, limit: number) {
  return text.length > limit ? `${text.slice(0, limit)}\n[message truncated]` : text;
}
