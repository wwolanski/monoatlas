export interface ProcessResult {
  runId: string;
  status: "completed" | "timeout" | "cancelled" | "error";
  exitCode: number | null;
  startedAt: string;
  finishedAt: string;
  stdout: string;
  stderr: string;
  outputBytes?: number;
  outputTruncated?: boolean;
  error?: string;
  bridgeError?: string;
}
