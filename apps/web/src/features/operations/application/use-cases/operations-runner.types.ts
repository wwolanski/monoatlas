export interface OperationsWorkspace {
  root: string;
  label: string;
  token: string;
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
  stdout: string;
  stderr: string;
  outputDownloads?: Record<"stdout" | "stderr", { bytes: number; complete: boolean }>;
  outputTruncated: { stdout: boolean; stderr: boolean };
}

export interface QueuedOperation {
  id: string;
  state: "queued" | "running";
  startedAt: string;
}

export interface OperationsRunnerPort {
  workspace(): Promise<OperationsWorkspace>;
  start(args: string[], stdin?: string): Promise<QueuedOperation>;
  status(id: string): Promise<OperationRun>;
  cancel(id: string): Promise<void>;
  output(id: string, stream: "stdout" | "stderr"): Promise<Blob>;
}
