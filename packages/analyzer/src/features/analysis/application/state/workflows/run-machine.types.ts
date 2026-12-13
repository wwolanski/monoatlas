type Phase = "loading" | "planning" | "executing" | "draining" | "finalizing";

type Outcome = "completed" | "failed" | "cancelled";

export type Failure = "INVALID_CONFIGURATION" | "PLANNING_FAILED" | "EXECUTION_FAILED" | "CLEANUP_FAILED" | "COMMIT_FAILED";

export type Terminal = { failures: readonly unknown[] } & (
  | { outcome: "completed"; reason: "COMPLETED" }
  | { outcome: "cancelled"; reason: "CANCELLED" }
  | { outcome: "failed"; reason: Failure }
);

export interface RunLifecycle {
  load(): Promise<boolean>;
  plan(): Promise<boolean>;
  execute(): Promise<void>;
  commit(cancelled: boolean, failures: readonly unknown[]): Promise<void>;
  abort(): void;
  cancelObservation(accepted: boolean, deadline: boolean): void;
  now(): number;
  deadlineMs?: number;
  signal?: AbortSignal;
  transition?(state: Phase | Outcome): void;
}
