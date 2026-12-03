import type { ChildProcess } from "node:child_process";
import type { WriteStream } from "node:fs";

type RunState = "queued" | "running" | "completed" | "cancelled";

interface CapturedOutput {
  file: string;
  stream: WriteStream;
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
