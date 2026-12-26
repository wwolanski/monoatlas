import type { AnalysisRunRecord } from "#src/features/analysis/domain/explain-run.types.js";
import type { RunEvent, RunFinal } from "#src/features/analysis/domain/run-types.types.js";
import type { UiStyleEvidence, UiStyleObservation } from "#src/features/analysis/domain/ui-style-report.types.js";
import type { createDiagnostic } from "#src/features/diagnostics/index.js";
import type { RepositorySelection } from "#src/features/repository/selection.js";

type AnalysisCommand = "check" | "lint" | "repo" | "typecheck" | "dead-code";
interface ExecutionSettings {
  concurrency: number;
  memoryBudgetMb: number;
  workerMemoryMb: number;
  timeoutMs: number;
}

export interface AnalysisOptions {
  root?: string;
  command?: AnalysisCommand;
  eslintArgs?: string[];
  scope?: { mode: "selected"; owners: string[] } | { mode: "affected"; paths: string[]; baseRevision?: string };
  execution?: Partial<ExecutionSettings>;
  cacheDirectory?: string | null;
  signal?: AbortSignal;
  budgetMs?: number;
  runId?: string;
  onRunEvent?: (event: RunEvent) => unknown;
  onRunFinal?: (final: RunFinal) => unknown;
  onRunRecord?: (record: AnalysisRunRecord) => unknown;
  onCommitStarted?: () => void;
  supervisor?: { register(pid: number): Promise<void>; retire(pid: number): void };
  onCheckResources?: (resources: Omit<ExecutionSettings, "timeoutMs"> & { capacity: number; automatic: string[] }, format: string) => void;
  write?: (message: string) => void;
  writeOutput?: (message: string, stream?: "stdout" | "stderr") => void;
}

export interface AnalysisReport {
  apiVersion: "monoatlas.analysis/v2";
  command: AnalysisCommand;
  root: string;
  format: string;
  status: "observed" | "partial" | "unknown" | "error";
  ok: boolean;
  diagnostics: ReturnType<typeof createDiagnostic>[];
  errors: Array<{ stage: string; message: string; code?: string }>;
  execution: { apiVersion: "monoatlas.execution/v2"; records: unknown[] };
  coverage: { apiVersion: "monoatlas.workspace-coverage/v1"; repoWide: false; owners: unknown[];
    selection?: RepositorySelection["summary"]; excluded?: readonly (string | object)[] } | null;
  workspace?: { selection?: RepositorySelection["summary"]; files?: readonly { path: string }[]; excluded?: readonly (string | object)[] };
  unknown: unknown[];
  styles?: UiStyleObservation[];
  styleEvidence?: UiStyleEvidence[];
  limitations: (string | { owner: object; code: string; message: string } |
    { owner: object; ruleId: string; reason: string })[];
  freshness: { status: "current" | "stale" | "unknown"; fingerprint: string | null; causes?: Array<{ kind: "source" | "observed-dependency" | "semantic" | "toolchain" | "cache-input" | "installation" | "dynamic-input" | "selection" | "cache-verification" | "verification"; path: null }> };
  evidenceFingerprint?: string;
  scope?: {
    selectedWorkspaceIds: string[];
    omittedWorkspaceIds: string[];
    full: boolean;
    mode?: string;
    requested?: unknown;
    fallbackReasons?: (string | { message?: string })[];
    fallbackFacts?: { path?: string | null; specifier?: string | null; reason?: string }[];
  };
  performance?: { resources?: { scheduled?: number; tasks?: number; capacity: number; memoryBudgetMb: number } };
  summary: { problems: number; errors: number; warnings: number; info: number };
  [field: string]: unknown;
}
