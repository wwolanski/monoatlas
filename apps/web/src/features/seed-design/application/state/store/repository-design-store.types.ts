import type { RepositoryDraftProjection } from "@web/features/seed-design/domain/repository-draft.types.js";

import type { RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

export interface RepositoryDesignState {
  text: string;
  projection: RepositoryDraftProjection;
  baseline: RepositoryModelConfig;
  reviewConfig: RepositoryModelConfig;
  notice: string | null;
  actions: {
    replaceText: (text: string) => void;
    importText: (text: string) => void;
    edit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig) => void;
  };
}
