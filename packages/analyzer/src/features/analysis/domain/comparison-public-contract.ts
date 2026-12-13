import {
  compareAnalysisReports as implementCompareAnalysisReports,
} from "#src/features/analysis/domain/analysis-comparison.js";
import type { AnalysisReportComparison } from "#src/features/analysis/domain/comparison-public-contract.types.js";

export const publicCompareAnalysisReports: (
  before: unknown,
  after: unknown,
  options?: { readonly beforeInputRevision?: string; readonly afterInputRevision?: string },
) => AnalysisReportComparison = implementCompareAnalysisReports;
