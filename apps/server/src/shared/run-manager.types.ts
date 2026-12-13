import type { ChildProcess } from "node:child_process";
import type { WriteStream } from "node:fs";

import type { ProcessSupervisor } from "./process-supervisor.ts";
import type { attachChannel } from "./run-channel.ts";
import type { RunHistory } from "./run-history.ts";

export type CancelCause = "user" | "timeout" | "shutdown" | "output-limit" | "stdin-failure";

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
  requestId?: string;
  events: RunHistory;
  channel?: ReturnType<typeof attachChannel>;
  supervisor?: ProcessSupervisor;
  cancellation?: {
    cause: CancelCause;
    acknowledgement?: { accepted: boolean; reason: string };
    forced?: boolean;
    cleanup?: "confirmed" | "residual";
  };
  cleanup?: "confirmed" | "residual";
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
