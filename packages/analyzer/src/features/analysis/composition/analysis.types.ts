import type { AnalysisRunRecord } from "#src/features/analysis/domain/explain-run.types.js";
import type { AnalysisOptions } from "#src/features/analysis/domain/run-options.types.js";
import type { RunObservation } from "#src/features/analysis/domain/run-types.types.js";

export interface WorkspaceRuntime {
  runId: string;
  signal: AbortSignal;
  deadlineMs?: number;
  supervisor: AnalysisOptions["supervisor"];
  observed: boolean;
  isolated: boolean;
  emit: (event: RunObservation) => string | undefined;
  record?(record: AnalysisRunRecord): void;
  cleanupFailures: { code: string; message: string }[];
  close?: () => void;
}
