import type { SeedDesignState } from "@explorer/features/seed-design/application/state/store/seed-design-store.types.js";

export const selectFeatureNames = (state: SeedDesignState): string[] => state.document.featureNames;
export const selectActiveFeatureName = (state: SeedDesignState): string => state.document.activeFeatureName;
export const selectOptions = (state: SeedDesignState): SeedDesignState["document"]["configuration"]["options"] => state.document.configuration.options;
export const selectSelection = (state: SeedDesignState): SeedDesignState["document"]["selection"] => state.document.selection;
export const selectSelectionNotice = (state: SeedDesignState): string | null => state.document.selectionNotice;
export const selectApplications = (state: SeedDesignState): SeedDesignState["document"]["applications"] => state.document.applications;
export const selectPaths = (state: SeedDesignState): SeedDesignState["document"]["paths"] => state.document.paths;
export const selectDesign = (state: SeedDesignState): SeedDesignState["projection"]["design"] => state.projection.design;
export const selectProject = (state: SeedDesignState): SeedDesignState["projection"]["project"] => state.projection.project;
export const selectProjectionError = (state: SeedDesignState): string | null => state.projection.error;
export const selectValid = (state: SeedDesignState): boolean => state.projection.error === null;
export const selectActions = (state: SeedDesignState): SeedDesignState["actions"] => state.actions;
export const selectLastChange = (state: SeedDesignState): SeedDesignState["lastChange"] => state.lastChange;
