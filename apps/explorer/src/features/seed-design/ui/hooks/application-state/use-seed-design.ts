import { useContext } from "react";
import { useStore } from "zustand";

import { selectActions, selectActiveFeatureName, selectApplications, selectDesign, selectFeatureNames, selectLastChange, selectOptions, selectPaths, selectProject, selectProjectionError, selectSelection, selectSelectionNotice, selectValid } from "@explorer/features/seed-design/application/state/selectors/seed-design-selectors.js";
import type { SeedDesignActions, SeedDesignChange } from "@explorer/features/seed-design/application/state/store/seed-design-store.types.js";
import type { SeedDocument, SeedProjection } from "@explorer/features/seed-design/domain/seed-document.types.js";
import { SeedDesignContext } from "@explorer/features/seed-design/ui/providers/application-state/seed-design-context.js";

import type { ArchitectureSelections, SeedProject } from "@monoatlas/analyzer/architecture";

interface SeedDesignView extends SeedDesignActions {
  featureNames: string[];
  activeFeatureName: string;
  options: ArchitectureSelections;
  selection: SeedDocument["selection"];
  selectionNotice: string | null;
  applications: SeedDocument["applications"];
  paths: SeedDocument["paths"];
  design: SeedProjection["design"];
  project: SeedProject;
  projectionError: string | null;
  valid: boolean;
  lastChange: SeedDesignChange | null;
}

export function useSeedDesign(): SeedDesignView {
  const store = useContext(SeedDesignContext);
  if (!store) throw new Error("Seed design bindings require SeedDesignProvider.");
  const featureNames = useStore(store, selectFeatureNames);
  const activeFeatureName = useStore(store, selectActiveFeatureName);
  const options = useStore(store, selectOptions);
  const selection = useStore(store, selectSelection);
  const selectionNotice = useStore(store, selectSelectionNotice);
  const applications = useStore(store, selectApplications);
  const paths = useStore(store, selectPaths);
  const design = useStore(store, selectDesign);
  const project = useStore(store, selectProject);
  const projectionError = useStore(store, selectProjectionError);
  const valid = useStore(store, selectValid);
  const actions = useStore(store, selectActions);
  const lastChange = useStore(store, selectLastChange);
  return { featureNames, activeFeatureName, options, selection, selectionNotice, applications, paths, design, project, projectionError, valid, lastChange, ...actions };
}
