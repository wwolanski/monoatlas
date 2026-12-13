import type {
  RepositoryModelConfig, AuthoredRepositoryConfig,
  RepositoryDesign
} from "#src/features/architecture/index.js";
import type { AnalysisReviewProjection, RepositoryDesignComparison } from "#src/features/inspection/domain/public-contract.types.js";
import {
  readAnalysisReviewReport as implementReadAnalysisReviewReport,
  compareRepositoryDesigns as implementCompareRepositoryDesigns,
} from "#src/features/inspection/domain/repository-review.js";

export const publicReadAnalysisReviewReport = implementReadAnalysisReviewReport as (
  report: unknown,
  expected?: { readonly expectedConfigFingerprint?: string; readonly expectedInputRevision?: string },
) => AnalysisReviewProjection;

export const compareRepositoryDesigns = implementCompareRepositoryDesigns as (
  before: RepositoryModelConfig | AuthoredRepositoryConfig | RepositoryDesign,
  after: RepositoryModelConfig | AuthoredRepositoryConfig | RepositoryDesign,
  options?: { readonly beforeReport?: unknown; readonly afterReport?: unknown; readonly beforeInputRevision?: string; readonly afterInputRevision?: string },
) => RepositoryDesignComparison;
