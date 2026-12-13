import type { RunEvent, RunFinal } from "@monoatlas/analyzer/run-events";

export interface OperationsWorkspace {
  root: string;
  label: string;
  instanceId?: string;
  capabilities?: string[];
}

type OperationRunState = "queued" | "running" | "completed" | "cancelled";

export interface OperationRun {
  id: string;
  args?: string[];
  state: OperationRunState;
  startedAt: string;
  finishedAt?: string;
  exitCode?: number | null;
  signal?: string | null;
  cancellationReason?: string;
  cleanup?: "confirmed" | "residual";
  cancellation?: {
    cause: "user" | "timeout" | "output-limit" | "stdin-failure" | "shutdown";
    acknowledgement?: { accepted: boolean; reason: string };
    forced?: boolean;
    cleanup?: "confirmed" | "residual";
  };
  analysis?: {
    channel: "unavailable" | "negotiating" | "streaming" | "complete" | "interrupted";
    final?: RunFinal;
    protocolFault?: boolean;
  };
  stdout: string;
  stderr: string;
  outputDownloads?: Record<"stdout" | "stderr", { bytes: number; complete: boolean }>;
  outputTruncated: { stdout: boolean; stderr: boolean };
}

export interface OperationHistory {
  events: readonly RunEvent[];
  gaps: readonly { from: number; to: number }[];
  eventsDrained: boolean;
}

export type QueuedOperation = Pick<OperationRun, "id" | "state" | "startedAt">;

export interface OperationsRunnerPort {
  workspace(): Promise<OperationsWorkspace>;
  restore(signal: AbortSignal): Promise<OperationRun | null>;
  forget(): void;
  start(args: string[], stdin?: string, signal?: AbortSignal): Promise<QueuedOperation>;
  status(id: string, signal?: AbortSignal): Promise<OperationRun>;
  history(id: string, signal: AbortSignal): AsyncIterable<OperationHistory>;
  cancel(id: string): Promise<void>;
  output(id: string, stream: "stdout" | "stderr", signal?: AbortSignal): Promise<Blob>;
}
