import type { AuthoredRepositoryConfigV4, RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

export interface RestoredRepositoryDraft {
  authoredConfig?: AuthoredRepositoryConfigV4;
  config: RepositoryModelConfig;
  baseline: RepositoryModelConfig;
  text: string;
  error: string | null;
  notice: string | null;
  selectedPath: string;
}
