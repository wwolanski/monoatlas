export type RunEventType =
  | "RUN_OPENED" | "PLAN_READY" | "BINDING_SELECTED" | "BINDING_SKIPPED"
  | "WORK_READY" | "CACHE_HIT" | "CACHE_MISS" | "WORK_SETTLED"
  | "ATTEMPT_STARTED" | "REPLY_ACCEPTED" | "REPLY_IGNORED" | "DEADLINE_REACHED" | "RETRY_SCHEDULED"
  | "CANCEL_REQUESTED" | "CANCEL_ACCEPTED" | "CANCEL_REJECTED" | "CLEANUP_CONFIRMED" | "CLEANUP_FAILED"
  | "EVIDENCE_COMMITTED" | "ASSESSMENT_RECORDED" | "RUN_TERMINATED";

export interface RunObservation {
  type: RunEventType;
  causeId?: string;
  command?: string;
  from?: string;
  to?: string;
  reason?: string;
  planDigest?: string;
  toolchainDigest?: string | null;
  workCount?: number;
  bindingCount?: number;
  budgets?: { concurrency: number; memoryBudgetMb: number; workerMemoryMb: number; timeoutMs: number };
  bindingIds?: string[];
  originIds?: string[];
  evidenceIds?: string[];
  gaps?: string[];
  referencesTotal?: number;
  referencesOmitted?: number;
  applicationId?: string;
  rule?: string;
  owner?: string;
  executor?: string;
  control?: string;
  targetSlice?: string;
  scope?: string;
  freshness?: string;
  verdict?: string;
  workId?: string;
  attempt?: number;
  producerDigest?: string;
  disposition?: string;
  lease?: string;
  remainingMs?: number;
  delayMs?: number;
  initiator?: string;
  resourceClass?: string;
  outcome?: string;
  reportFingerprint?: string;
}

export type RunEvent = RunObservation & {
  apiVersion: "monoatlas.run-event/v1";
  runId: string;
  seq: number;
  eventId: string;
  elapsedMs: number;
  origin: "root" | "work";
} & (
  | { type: "RUN_OPENED"; command: string }
  | { type: "RUN_TERMINATED"; outcome: string; reason: string }
  | { type: Exclude<RunEventType, "RUN_OPENED" | "RUN_TERMINATED"> }
);

type Count = number | null;
export type RunFinal = {
  apiVersion: "monoatlas.run-final/v1";
  runId: string;
  seq: number;
} & (
  | { kind: "not-started"; seq: 0; reason: string }
  | {
    kind: "committed";
    outcome: string;
    command: string;
    reportVersion: string;
    status: string;
    ok: boolean;
    diagnostics: { error: Count; warning: Count; info: Count };
    analysisErrors: Count;
    unknown: Count;
    selectedOwners: Count;
    omittedOwners: Count;
    coverageGaps: Count;
    freshness: string;
    evidenceFingerprint: string | null;
    limitations: string[];
  }
);

export type RunIpc = { apiVersion: "monoatlas.run-ipc/v1" } & (
  | { type: "HELLO"; versions: number[] }
  | ({ runId: string } & (
    | { type: "START"; version: 1; budgetMs: number }
    | { type: "READY"; eligible: boolean }
    | { type: "CANCEL"; reason: string }
    | { type: "CANCEL_ACK"; accepted: boolean; reason: string }
    | { type: "EVENT"; event: RunEvent }
    | { type: "LOSS"; first: number; last: number }
    | { type: "FINAL"; final: RunFinal }
  ))
);

export interface RunTrace {
  events: RunEvent[];
  final: RunFinal | null;
  gaps: { from: number; to: number }[];
  truncated: boolean;
}

export type RunParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; issues: { path: string; code: string }[] };

export interface RunObserverOptions {
  runId?: string;
  /** Return promptly. Slow callbacks share the analysis event loop. */
  onRunEvent?: (event: RunEvent) => unknown;
  onRunFinal?: (final: RunFinal) => unknown;
  signal?: AbortSignal;
  budgetMs?: number;
}
