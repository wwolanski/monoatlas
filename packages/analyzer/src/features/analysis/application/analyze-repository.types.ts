import type { AnalysisReport } from "#src/features/analysis/domain/run-options.types.js";
import type { createPortAdapterGraph } from "#src/features/architecture/index.js";

export interface AnalysisIssue {
  stage?: string;
  message: string;
  field?: string;
  code?: string;
  hint?: string;
  requiredVersion?: string;
  actualVersion?: string | null;
}

export interface ConfigurationFailure extends AnalysisReport {
  status: "error";
  ok: false;
  errors: (AnalysisIssue & { stage: string })[];
  lintResults: [];
  providerSummary: AnalysisReport["summary"];
  coverage: null;
  freshness: { status: "unknown"; fingerprint: null };
  portsAndAdapters: ReturnType<typeof createPortAdapterGraph>;
  configuration: { status: "invalid"; fingerprint: null };
  repository: null;
  performance: NonNullable<AnalysisReport["performance"]> & {
    apiVersion: "monoatlas.analysis-performance/v1";
    stages: [];
    counts: Record<string, number>;
    inputFingerprint: null;
  };
}
