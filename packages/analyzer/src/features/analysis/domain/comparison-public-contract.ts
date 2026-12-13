import {
  compareAnalysisReports as implementCompareAnalysisReports,
} from "#src/features/analysis/domain/analysis-comparison.js";

export interface AnalysisReportChanges {
  readonly introduced: readonly Readonly<Record<string, unknown>>[];
  readonly resolved: readonly Readonly<Record<string, unknown>>[];
  readonly unchangedCount: number;
  readonly changed: readonly { readonly before: Readonly<Record<string, unknown>>; readonly after: Readonly<Record<string, unknown>> }[];
  readonly status?: string;
  readonly uncertain?: { readonly introduced: number; readonly resolved: number };
}

export interface AnalysisReportComparison {
  readonly apiVersion: "monoatlas.analysis-comparison/v1";
  readonly status: "invalid" | "changed" | "unchanged";
  readonly validation: { readonly status: "valid" | "invalid"; readonly before: readonly unknown[]; readonly after: readonly unknown[] };
  readonly findings: AnalysisReportChanges;
  readonly policyChanges: AnalysisReportChanges & Readonly<Record<string, unknown>>;
  readonly dependencies: AnalysisReportChanges & Readonly<Record<string, unknown>>;
  readonly publicContracts: AnalysisReportChanges & Readonly<Record<string, unknown>>;
  readonly verification: AnalysisReportChanges & Readonly<Record<string, unknown>>;
  readonly freshness: Readonly<Record<string, unknown>>;
  readonly limitations: readonly string[];
}

export const publicCompareAnalysisReports: (
  before: unknown,
  after: unknown,
  options?: { readonly beforeInputRevision?: string; readonly afterInputRevision?: string },
) => AnalysisReportComparison = implementCompareAnalysisReports;
