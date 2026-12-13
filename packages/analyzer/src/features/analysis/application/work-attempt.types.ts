import type { ProviderError, ProviderHandle, ProviderLaunch, ProviderReply, ProviderTask } from "#src/features/analysis/application/ports/out/types/provider-launch-port.js";
import type { RunObservation } from "#src/features/analysis/domain/run-types.types.js";

export interface WorkOptions {
  runId?: string;
  signal?: AbortSignal;
  timeoutMs: number;
  cleanupTimeoutMs?: number;
  deadlineMs?: number;
  launch(request: ProviderLaunch): ProviderHandle;
  inputUnchanged?(task: ProviderTask): boolean;
  emit?(event: RunObservation): string;
}

export interface Attempt {
  attempt: number;
  lease: string;
  startedAtMs: number;
  queueWaitMs: number;
  endedAtMs?: number;
  reason?: string;
  error?: { code: string };
}

export interface WorkResult extends ProviderReply {
  attempts: Attempt[];
  workId: string;
  cleanupError?: ProviderError & { resourceId?: string };
  blockedBy?: string;
  retryDenied?: string;
  disposition: "completed" | "failed" | "cancelled" | "timed-out" | "blocked" | "skipped" | "unavailable" | "cached";
}
