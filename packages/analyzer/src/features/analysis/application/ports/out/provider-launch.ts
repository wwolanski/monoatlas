export interface ProviderError {
  code: string;
  message: string;
}

export interface ProviderReply {
  id: string;
  output?: unknown;
  error?: ProviderError;
  performance?: Record<string, unknown>;
  cacheHit?: { producerId: string };
}

export interface ProviderTask {
  id: string;
  context?: Record<string, unknown>;
  workId?: string;
  bindingIds?: string[];
  resourceClass?: "provider" | "worker" | "process";
  inputDigest?: string;
  prerequisites?: readonly string[];
  skip?: "skipped" | "unavailable";
  cached?: { result: ProviderReply; producerDigest: string };
  transientRead?: { maxAttempts: number; delayMs: number };
}

export interface ProviderLaunch {
  task: ProviderTask;
  runId: string;
  workId: string;
  attempt: number;
  inputDigest?: string;
  timeoutMs: number;
  deadlineMs: number;
  hostDeadlineMs?: number;
  cleanupTimeoutMs: number;
  signal: AbortSignal;
  cold: boolean;
}

// Receipt and resource release are independent. Cleanup rejects if the adapter
// cannot establish release, even if a valid reply arrived earlier.
export interface ProviderHandle {
  promise: Promise<ProviderReply>;
  cleanup: Promise<void>;
  cancel(code: string, message: string): void;
  resourceId?: string;
}
