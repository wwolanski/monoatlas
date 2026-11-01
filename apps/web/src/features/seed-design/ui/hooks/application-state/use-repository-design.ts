import { useContext } from "react";
import { useStore } from "zustand";

import { selectRepositoryActions, selectRepositoryBaseline, selectRepositoryNotice, selectRepositoryProjection, selectRepositoryReviewConfig, selectRepositoryText } from "@web/features/seed-design/application/state/selectors/repository-design-selectors.js";
import type { RepositoryDesignState } from "@web/features/seed-design/application/state/store/repository-design-store.types.js";
import { RepositoryDesignContext } from "@web/features/seed-design/ui/providers/application-state/repository-design-context.js";

export function useRepositoryDesign(): Omit<RepositoryDesignState, "actions"> & RepositoryDesignState["actions"] {
  const store = useContext(RepositoryDesignContext);
  if (!store) throw new Error("Repository design requires its composition provider.");
  const text = useStore(store, selectRepositoryText);
  const projection = useStore(store, selectRepositoryProjection);
  const baseline = useStore(store, selectRepositoryBaseline);
  const reviewConfig = useStore(store, selectRepositoryReviewConfig);
  const notice = useStore(store, selectRepositoryNotice);
  const actions = useStore(store, selectRepositoryActions);
  return { text, projection, baseline, reviewConfig, notice, ...actions };
}
