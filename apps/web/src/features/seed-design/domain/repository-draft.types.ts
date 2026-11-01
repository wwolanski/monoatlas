import type { RepositoryModelConfig, RepositoryModelReference } from "@repoatlas/analyzer/architecture";

export interface RepositoryDraftProjection {
  config: RepositoryModelConfig | null;
  reference: RepositoryModelReference | null;
  error: string | null;
}
