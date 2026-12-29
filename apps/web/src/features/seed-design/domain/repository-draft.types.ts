import type { AuthoredRepositoryConfigV4, RepositoryModelConfig, RepositoryModelReference } from "@monoatlas/analyzer/architecture";

export interface RepositoryDraftProjection {
  authoredConfig?: AuthoredRepositoryConfigV4;
  config: RepositoryModelConfig | null;
  reference: RepositoryModelReference | null;
  error: string | null;
}
