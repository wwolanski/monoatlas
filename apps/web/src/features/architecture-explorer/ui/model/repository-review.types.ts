import type { AnalysisReviewProjection, RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

export type JsonRecord = Record<string, unknown>;
export type Filters = { owner: string; runtime: boolean; typeOnly: boolean; query: string; provenance: string };
export interface RepositoryReviewProps {
  config: RepositoryModelConfig;
  baseline: RepositoryModelConfig;
  onAnalysisProjectionChange?: (projection: AnalysisReviewProjection | null) => void;
}
