import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const MAX_QUEUED_RUNS = 8;
const MAX_RETAINED_RUNS = 8;
const MAX_OUTPUT_TAIL_BYTES = 128 * 1024;
const MAX_OUTPUT_FILE_BYTES = 64 * 1024 * 1024;
const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const CANCEL_GRACE_MS = 3000;

type RunState = "queued" | "running" | "completed" | "cancelled";
export type OutputName = "stdout" | "stderr";

interface CapturedOutput {
  file: string;
  stream: ReturnType<typeof createWriteStream>;
  tail: Buffer;
  bytes: number;
  fileBytes: number;
  truncated: boolean;
  fileTruncated: boolean;
  error?: string;
}

export interface RunRecord {
  id: string;
  args: string[];
  stdin?: string;
  cancellationReason?: string;
  state: RunState;
  startedAt: string;
  finishedAt?: string;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
  child?: ChildProcess;
  timeout?: NodeJS.Timeout;
  killTimeout?: NodeJS.Timeout;
  cancelled: boolean;
  settling: boolean;
  statusRevision: number;
  stdout: CapturedOutput;
  stderr: CapturedOutput;
  settled: Promise<void>;
  resolveSettled: () => void;
}

export interface RunManagerOptions {
  repositoryRoot: string;
  cliPath: string;
  outputDirectory?: string;
  runTimeoutMs?: number;
  maxOutputFileBytes?: number;
}

function outputRecord(file: string): CapturedOutput {
  const output: CapturedOutput = {
    file,
    stream: createWriteStream(file, { flags: "wx" }),
    tail: Buffer.alloc(0),
    bytes: 0,
    fileBytes: 0,
    truncated: false,
    fileTruncated: false,
  };
  output.stream.on("error", (error: Error) => { output.error = error.message; });
  return output;
}

function capture(output: CapturedOutput, chunk: Buffer, maxOutputFileBytes: number): boolean {
  output.bytes += chunk.length;
  const remaining = maxOutputFileBytes - output.fileBytes;
  if (remaining > 0) {
    const saved = chunk.subarray(0, remaining);
    output.stream.write(saved);
    output.fileBytes += saved.length;
  }
  const combined = Buffer.concat([output.tail, chunk]);
  if (combined.length > MAX_OUTPUT_TAIL_BYTES) {
    output.truncated = true;
    output.tail = combined.subarray(combined.length - MAX_OUTPUT_TAIL_BYTES);
  } else {
    output.tail = combined;
  }
  if (output.fileBytes >= maxOutputFileBytes && output.bytes > output.fileBytes) output.truncated = true;
  if (output.fileBytes >= maxOutputFileBytes && output.bytes > output.fileBytes) output.fileTruncated = true;
  return output.fileTruncated;
}

function endOutput(output: CapturedOutput): Promise<void> {
  if (output.error) return Promise.resolve();
  return new Promise((resolvePromise) => {
    output.stream.once("finish", resolvePromise);
    output.stream.once("error", (error: Error) => {
      output.error = error.message;
      resolvePromise();
    });
    output.stream.end();
  });
}

function signalProcessTree(child: ChildProcess, signal: NodeJS.Signals, force = false): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    const args = ["/PID", String(child.pid), "/T", ...(force ? ["/F"] : [])];
    const taskkill = spawn("taskkill", args, { stdio: "ignore", windowsHide: true });
    taskkill.once("error", () => child.kill(force ? "SIGKILL" : signal));
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
}

export class WorkspaceRunManager {
  readonly outputDirectory: string;
  private readonly repositoryRoot: string;
  private readonly cliPath: string;
  private readonly runTimeoutMs: number;
  private readonly maxOutputFileBytes: number;
  private readonly runs = new Map<string, RunRecord>();
  private readonly queue: RunRecord[] = [];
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
    this.outputDirectory = options.outputDirectory ?? resolve(tmpdir(), `repoatlas-web-${process.pid}-${randomUUID()}`);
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
      outputBytes: { stdout: run.stdout.bytes, stderr: run.stderr.bytes },
      outputLimitBytes: this.maxOutputFileBytes,
      outputTruncated: { stdout: run.stdout.truncated, stderr: run.stderr.truncated },
      outputDownloads: {
        stdout: { filename: `repoatlas-${run.id}-stdout.txt`, bytes: run.stdout.fileBytes, complete: !run.stdout.fileTruncated },
        stderr: { filename: `repoatlas-${run.id}-stderr.txt`, bytes: run.stderr.fileBytes, complete: !run.stderr.fileTruncated },
      },
    };
  }

  async create(args: string[], stdin?: string): Promise<RunRecord> {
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
    void this.startNext();
    return run;
  }

  cancel(run: RunRecord, reason = "Cancelled by user."): void {
    if (run.cancelled || run.settling || run.state === "completed" || run.state === "cancelled") return;
    run.cancelled = true;
    run.cancellationReason = reason;
    run.statusRevision += 1;
    delete run.stdin;
    if (run.state === "queued") {
      const index = this.queue.indexOf(run);
      if (index >= 0) this.queue.splice(index, 1);
      void this.settle(run, "cancelled", null, null);
      return;
    }
    if (!run.child) return;
    signalProcessTree(run.child, "SIGTERM");
    run.killTimeout = setTimeout(() => {
      if (run.child) signalProcessTree(run.child, "SIGKILL", true);
    }, CANCEL_GRACE_MS);
  }

  async close(): Promise<void> {
    this.closing = true;
    if (this.pendingCreates > 0) {
      await new Promise<void>((resolvePromise) => this.pendingCreateWaiters.push(resolvePromise));
    }
    for (const run of this.runs.values()) this.cancel(run, "The command exceeded the local output limit.");
    await Promise.all([...this.runs.values()].map((run) => run.settled));
    await fs.rm(this.outputDirectory, { recursive: true, force: true });
  }

  private async trimRuns(): Promise<void> {
    const completed = [...this.runs.values()].filter((run) => run.state === "completed" || run.state === "cancelled");
    while (completed.length > MAX_RETAINED_RUNS) {
      const oldest = completed.shift();
      if (!oldest) return;
      this.runs.delete(oldest.id);
      await fs.rm(resolve(this.outputDirectory, oldest.id), { recursive: true, force: true });
    }
  }

  private async settle(run: RunRecord, state: "completed" | "cancelled", exitCode: number | null, signal: NodeJS.Signals | null): Promise<void> {
    if (run.settling || run.finishedAt) return;
    run.settling = true;
    if (run.timeout) clearTimeout(run.timeout);
    if (run.killTimeout) clearTimeout(run.killTimeout);
    await Promise.allSettled([endOutput(run.stdout), endOutput(run.stderr)]);
    run.state = state;
    run.exitCode = exitCode;
    run.signal = signal;
    run.finishedAt = new Date().toISOString();
    run.statusRevision += 1;
    if (this.active === run) this.active = undefined;
    run.resolveSettled();
    await this.trimRuns();
    void this.startNext();
  }

  private async execute(run: RunRecord): Promise<void> {
    if (this.closing || run.cancelled) {
      await this.settle(run, "cancelled", null, null);
      return;
    }
    this.active = run;
    run.state = "running";
    run.statusRevision += 1;
    const child = spawn(process.execPath, [this.cliPath, ...run.args], {
      cwd: this.repositoryRoot,
      env: process.env,
      stdio: [run.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    run.child = child;
    if (child.stdin) {
      child.stdin.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code !== "EPIPE") this.cancel(run, "Could not send the seed design to the CLI.");
      });
      child.stdin.end(run.stdin);
    }
    delete run.stdin;
    const captureStream = (output: CapturedOutput, chunk: Buffer) => {
      if (chunk.length > 0) run.statusRevision += 1;
      if (capture(output, chunk, this.maxOutputFileBytes)) this.cancel(run, "The command exceeded the local output limit.");
    };
    child.stdout?.on("data", (chunk: Buffer) => captureStream(run.stdout, chunk));
    child.stderr?.on("data", (chunk: Buffer) => captureStream(run.stderr, chunk));
    run.timeout = setTimeout(() => this.cancel(run, "The command exceeded the workspace time limit."), this.runTimeoutMs);
    child.once("error", (error) => {
      captureStream(run.stderr, Buffer.from(`${error.message}\n`));
      void this.settle(run, run.cancelled ? "cancelled" : "completed", null, null);
    });
    child.once("close", (code, signal) => {
      void this.settle(run, run.cancelled ? "cancelled" : "completed", code, signal);
    });
  }

  private async startNext(): Promise<void> {
    if (this.active || this.closing) return;
    const next = this.queue.shift();
    if (next) await this.execute(next);
  }
}
