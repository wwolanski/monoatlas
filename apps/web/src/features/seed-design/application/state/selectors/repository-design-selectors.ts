import type { RepositoryDesignState } from "@web/features/seed-design/application/state/store/repository-design-store.types.js";

export const selectRepositoryText = (state: RepositoryDesignState): RepositoryDesignState["text"] => state.text;
export const selectRepositoryProjection = (state: RepositoryDesignState): RepositoryDesignState["projection"] => state.projection;
export const selectRepositoryBaseline = (state: RepositoryDesignState): RepositoryDesignState["baseline"] => state.baseline;
export const selectRepositoryReviewConfig = (state: RepositoryDesignState): RepositoryDesignState["reviewConfig"] => state.reviewConfig;
export const selectRepositoryNotice = (state: RepositoryDesignState): RepositoryDesignState["notice"] => state.notice;
export const selectRepositoryActions = (state: RepositoryDesignState): RepositoryDesignState["actions"] => state.actions;
