import type { RepositoryModelConfig, RepositoryModelReference } from "@monoatlas/analyzer/architecture";

export interface RepositoryDraftProjection {
  config: RepositoryModelConfig | null;
  reference: RepositoryModelReference | null;
  error: string | null;
}
