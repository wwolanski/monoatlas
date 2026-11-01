import { createStore, type StoreApi } from "zustand/vanilla";

import type { RepositoryDesignState } from "@web/features/seed-design/application/state/store/repository-design-store.types.js";
import { initialRepositoryConfig, projectRepositoryDraft } from "@web/features/seed-design/domain/repository-draft.js";

import type { RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

export function createRepositoryDesignStore(config: RepositoryModelConfig = initialRepositoryConfig()): StoreApi<RepositoryDesignState> {
  const text = JSON.stringify(config, null, 2);
  return createStore<RepositoryDesignState>((set, get) => ({ text, projection: projectRepositoryDraft(text), baseline: config, reviewConfig: config, notice: null,
    actions: {
      replaceText: (value) => {
        const projection = projectRepositoryDraft(value);
        set({ text: value, projection, ...(projection.config ? { reviewConfig: projection.config } : {}), notice: null });
      },
      importText: (value) => {
        const projection = projectRepositoryDraft(value);
        if (!projection.config) { set({ notice: `Import rejected: ${projection.error}` }); return; }
        set({ text: JSON.stringify(projection.config, null, 2), projection, baseline: projection.config, reviewConfig: projection.config, notice: "Design imported. Analysis not run." });
      },
      edit: (update) => {
        const current = get().projection.config;
        if (!current) return;
        try {
          const candidate = JSON.stringify(update(current), null, 2);
          const projection = projectRepositoryDraft(candidate);
          if (projection.error) { set({ notice: projection.error }); return; }
          set({ text: candidate, projection, reviewConfig: projection.config as RepositoryModelConfig, notice: null });
        } catch (error) { set({ notice: error instanceof Error ? error.message : String(error) }); }
      },
    },
  }));
}
