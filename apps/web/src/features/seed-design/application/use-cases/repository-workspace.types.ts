import type { RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

export interface RestoredRepositoryDraft {
  config: RepositoryModelConfig;
  baseline: RepositoryModelConfig;
  text: string;
  error: string | null;
  notice: string | null;
  selectedPath: string;
}
