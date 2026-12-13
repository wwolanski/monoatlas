import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { ProcessSupervisor } from "./process-supervisor.ts";
import { attachChannel } from "./run-channel.ts";
import { RunHistory } from "./run-history.ts";
import { capture, endOutput, outputRecord } from "./run-output.ts";
import type { CancelCause, RunRecord } from "./run-manager.types.ts";

const MAX_QUEUED_RUNS = 8;
const MAX_RETAINED_RUNS = 8;
const MAX_OUTPUT_FILE_BYTES = 64 * 1024 * 1024;
const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const CANCEL_GRACE_MS = 3000;

type CapturedOutput = RunRecord["stdout"];

interface RunManagerOptions {
  repositoryRoot: string;
  cliPath: string;
  outputDirectory?: string;
  runTimeoutMs?: number;
  maxOutputFileBytes?: number;
}

export class RequestConflictError extends Error {}

interface Reservation {
  digest: string;
  admission: Promise<RunRecord>;
  run?: RunRecord;
}

const cancelMessages = {
  user: "Cancelled by user.",
  shutdown: "The workspace server is shutting down.",
  timeout: "The command exceeded the workspace time limit.",
  "output-limit": "The command exceeded the local output limit.",
  "stdin-failure": "Could not send the seed design to the CLI.",
};

export class WorkspaceRunManager {
  readonly outputDirectory: string;
  private readonly repositoryRoot: string;
  private readonly cliPath: string;
  private readonly runTimeoutMs: number;
  private readonly maxOutputFileBytes: number;
  private readonly runs = new Map<string, RunRecord>();
  private readonly queue: RunRecord[] = [];
  private readonly reservations = new Map<string, Reservation>();
  private quarantined = false;
  private active?: RunRecord;
  private closing = false;
  private pendingCreates = 0;
  private readonly pendingCreateWaiters: Array<() => void> = [];

  private releaseCreateSlot(): void {
    this.pendingCreates -= 1;
    if (this.pendingCreates === 0) {
      for (const resolvePromise of this.pendingCreateWaiters.splice(0)) resolvePromise();
    }
  }

  constructor(options: RunManagerOptions) {
    this.repositoryRoot = options.repositoryRoot;
    this.cliPath = options.cliPath;
    this.outputDirectory = options.outputDirectory ?? resolve(tmpdir(), `monoatlas-web-${process.pid}-${randomUUID()}`);
    this.runTimeoutMs = options.runTimeoutMs ?? RUN_TIMEOUT_MS;
    this.maxOutputFileBytes = options.maxOutputFileBytes ?? MAX_OUTPUT_FILE_BYTES;
    if (!Number.isSafeInteger(this.maxOutputFileBytes) || this.maxOutputFileBytes < 1 || this.maxOutputFileBytes > MAX_OUTPUT_FILE_BYTES) {
      throw new RangeError(`maxOutputFileBytes must be between 1 and ${MAX_OUTPUT_FILE_BYTES}.`);
    }
  }

  async initialize(): Promise<void> {
    await fs.mkdir(this.outputDirectory, { recursive: false, mode: 0o700 });
  }

  get(id: string): RunRecord | undefined {
    return this.runs.get(id);
  }

  summary(run: RunRecord): Record<string, unknown> {
    return {
      id: run.id,
      state: run.state,
      args: run.args,
      startedAt: run.startedAt,
      ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
      ...(run.state === "completed" ? { exitCode: run.exitCode, signal: run.signal } : {}),
      stdout: run.stdout.tail.toString("utf8"),
      stderr: run.stderr.tail.toString("utf8"),
      cancellationReason: run.cancellationReason,
      cancellation: run.cancellation,
      cleanup: run.cleanup,
      analysis: run.events.summary(),
      outputBytes: { stdout: run.stdout.bytes, stderr: run.stderr.bytes },
      outputLimitBytes: this.maxOutputFileBytes,
      outputTruncated: { stdout: run.stdout.truncated, stderr: run.stderr.truncated },
      outputDownloads: {
        stdout: { filename: `monoatlas-${run.id}-stdout.txt`, bytes: run.stdout.fileBytes, complete: !run.stdout.fileTruncated && !run.stdout.error },
        stderr: { filename: `monoatlas-${run.id}-stderr.txt`, bytes: run.stderr.fileBytes, complete: !run.stderr.fileTruncated && !run.stderr.error },
      },
    };
  }

  lookup(requestId: string): RunRecord | "pending" | undefined {
    const entry = this.reservations.get(requestId);
    return entry ? entry.run ?? "pending" : undefined;
  }

  create(args: string[], stdin?: string, requestId?: string): Promise<RunRecord> {
    if (!requestId) return this.admit(args, stdin);
    const digest = createHash("sha256").update(JSON.stringify([args, stdin !== undefined, stdin])).digest("hex");
    const previous = this.reservations.get(requestId);
    if (previous) {
      if (previous.digest !== digest) return Promise.reject(new RequestConflictError("Request ID already in use."));
      return previous.admission;
    }
    const admission = this.admit(args, stdin, requestId);
    const entry: Reservation = { digest, admission };
    this.reservations.set(requestId, entry);
    void admission.then((run) => { entry.run = run; }, () => { this.reservations.delete(requestId); });
    return admission;
  }

  private async admit(args: string[], stdin?: string, requestId?: string): Promise<RunRecord> {
    if (this.quarantined) throw new Error("Worker cleanup failed. Restart the workspace after checking residual processes.");
    if (this.closing) throw new Error("The workspace server is shutting down.");
    if (this.queue.length + this.pendingCreates >= MAX_QUEUED_RUNS) throw new Error("The command queue is full.");
    this.pendingCreates += 1;
    const id = randomUUID();
    const runDirectory = resolve(this.outputDirectory, id);
    try {
      await fs.mkdir(runDirectory, { mode: 0o700 });
    } catch (error) {
      this.releaseCreateSlot();
      throw error;
    }
    let resolveSettled = () => {};
    const settled = new Promise<void>((resolvePromise) => { resolveSettled = resolvePromise; });
    let stdout: CapturedOutput;
    let stderr: CapturedOutput;
    try {
      stdout = outputRecord(resolve(runDirectory, "stdout.log"));
      stderr = outputRecord(resolve(runDirectory, "stderr.log"));
    } catch (error) {
      this.releaseCreateSlot();
      await fs.rm(runDirectory, { recursive: true, force: true });
      throw error;
    }
    const run: RunRecord = {
      id,
      requestId,
      events: new RunHistory(id),
      args,
      stdin,
      state: "queued",
      startedAt: new Date().toISOString(),
      cancelled: false,
      settling: false,
      statusRevision: 0,
      stdout,
      stderr,
      settled,
      resolveSettled,
    };
    this.runs.set(id, run);
    this.queue.push(run);
    this.releaseCreateSlot();
    if (this.closing || this.quarantined) this.cancel(run, "shutdown");
    else this.startNext();
    return run;
  }

  private force(run: RunRecord): void {
    if (run.settling || !run.cancellation || run.cancellation.forced) return;
    run.cancellation.forced = true;
    run.statusRevision += 1;
    run.supervisor?.signal(true);
  }

  cancel(run: RunRecord, cause: CancelCause = "user"): void {
    if (run.settling || run.finishedAt) return;
    const hard = cause === "timeout" || cause === "output-limit";
    if (run.cancelled) {
      if (hard) this.force(run);
      return;
    }
    run.cancelled = true;
    run.cancellation = { cause };
    run.cancellationReason = cancelMessages[cause];
    run.statusRevision += 1;
    delete run.stdin;
    if (run.state === "queued") {
      const index = this.queue.indexOf(run);
      if (index >= 0) this.queue.splice(index, 1);
      void this.settle(run, null, null);
      return;
    }
    if (hard) {
      this.force(run);
      return;
    }
    if (!run.channel?.cancel(cause)) run.supervisor?.signal(false);
    run.killTimeout = setTimeout(() => this.force(run), CANCEL_GRACE_MS);
  }

  async close(): Promise<void> {
    this.closing = true;
    if (this.pendingCreates > 0) {
      await new Promise<void>((resolvePromise) => this.pendingCreateWaiters.push(resolvePromise));
    }
    for (const run of this.runs.values()) this.cancel(run, "shutdown");
    await Promise.all([...this.runs.values()].map((run) => run.settled));
    this.runs.clear();
    this.reservations.clear();
    await fs.rm(this.outputDirectory, { recursive: true, force: true });
  }

  private async trimRuns(): Promise<void> {
    const completed = [...this.runs.values()].filter((run) => run.state === "completed" || run.state === "cancelled");
    while (completed.length > MAX_RETAINED_RUNS) {
      const oldest = completed.shift();
      if (!oldest) return;
      this.runs.delete(oldest.id);
      if (oldest.requestId) this.reservations.delete(oldest.requestId);
      await fs.rm(resolve(this.outputDirectory, oldest.id), { recursive: true, force: true });
    }
  }

  private async settle(run: RunRecord, exitCode: number | null, signal: NodeJS.Signals | null): Promise<void> {
    if (run.settling || run.finishedAt) return;
    run.settling = true;
    if (run.timeout) clearTimeout(run.timeout);
    if (run.killTimeout) clearTimeout(run.killTimeout);
    await Promise.allSettled([endOutput(run.stdout), endOutput(run.stderr)]);
    run.channel?.close();
    run.events.seal();
    const clean = await (run.supervisor?.close() ?? true);
    run.cleanup = clean ? "confirmed" : "residual";
    if (run.cancellation) run.cancellation.cleanup = run.cleanup;
    if (!clean) {
      this.quarantined = true;
      for (const queued of [...this.queue]) this.cancel(queued, "shutdown");
    }
    run.state = run.cancelled && (run.cancellation?.acknowledgement?.accepted !== false
      || run.cancellation?.forced) ? "cancelled" : "completed";
    run.exitCode = exitCode;
    run.signal = signal;
    run.finishedAt = new Date().toISOString();
    run.statusRevision += 1;
    if (this.active === run) this.active = undefined;
    run.resolveSettled();
    await this.trimRuns().catch(() => { /* Retry residual file cleanup at server shutdown. */ });
    this.startNext();
  }

  private execute(run: RunRecord): void {
    this.active = run;
    run.state = "running";
    run.statusRevision += 1;
    const deadline = performance.now() + this.runTimeoutMs;
    const env: NodeJS.ProcessEnv = { ...process.env, MONOATLAS_SUPERVISED: "1" };
    delete env.MONOATLAS_RUN_TRACE;
    const child = spawn(process.execPath, [this.cliPath, ...run.args], {
      cwd: this.repositoryRoot,
      env,
      stdio: [run.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe", "ipc"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    run.child = child;
    const supervisor = new ProcessSupervisor(child);
    run.supervisor = supervisor;
    run.channel = attachChannel(run, child, supervisor, deadline);
    if (child.stdin) {
      child.stdin.on("error", () => this.cancel(run, "stdin-failure"));
      child.stdin.end(run.stdin);
    }
    delete run.stdin;
    const captureStream = (output: CapturedOutput, chunk: Buffer) => {
      if (chunk.length > 0) run.statusRevision += 1;
      if (capture(output, chunk, this.maxOutputFileBytes)) this.cancel(run, "output-limit");
    };
    child.stdout?.on("data", (chunk: Buffer) => captureStream(run.stdout, chunk));
    child.stderr?.on("data", (chunk: Buffer) => captureStream(run.stderr, chunk));
    run.timeout = setTimeout(() => this.cancel(run, "timeout"), Math.max(0, deadline - performance.now()));
    child.on("error", (error) => {
      if (!child.pid) captureStream(run.stderr, Buffer.from(`${error.message}\n`));
    });
    // A parent-initiated IPC disconnect can suppress ChildProcess.close in
    // Node. In that case drain each descriptor explicitly before settling.
    const drained = [
      new Promise<void>((done) => child.once("disconnect", done)),
      ...[child.stdout, child.stderr].map((stream) =>
        new Promise<void>((done) => { if (stream) stream.once("close", done); else done(); })),
    ];
    child.once("exit", (code, signal) => {
      void supervisor.close();
      void Promise.all(drained).then(() => this.settle(run, code, signal));
    });
    child.once("close", (code, signal) => {
      void this.settle(run, code, signal);
    });
  }

  private startNext(): void {
    if (this.active || this.closing || this.quarantined) return;
    const next = this.queue.shift();
    if (!next) return;
    try {
      this.execute(next);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not start the workspace command.";
      capture(next.stderr, Buffer.from(message), this.maxOutputFileBytes);
      void this.settle(next, null, null);
    }
  }
}
