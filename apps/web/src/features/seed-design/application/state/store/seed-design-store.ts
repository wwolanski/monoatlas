import { createStore, type StoreApi } from "zustand/vanilla";

import type { SeedDesignActions, SeedDesignState } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { editSeedDesign } from "@web/features/seed-design/application/use-cases/edit-seed-design.js";
import { createSeedDocument, projectSeedDesign } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import type { SeedEdit } from "@web/features/seed-design/domain/seed-document.types.js";

/** A mounted editor owns one store; neither React nor a process-wide singleton owns the document. */
export function createSeedDesignStore(): StoreApi<SeedDesignState> {
  return createStore<SeedDesignState>()((set) => {
    const document = createSeedDocument();
    const edit = (command: SeedEdit): void => set((state) => {
      const next = editSeedDesign(state.document, command);
      if (next === state.document) return state;
      const projectionChanged = next.configuration !== state.document.configuration || next.featureNames !== state.document.featureNames ||
        next.selection !== state.document.selection || next.rootPaths !== state.document.rootPaths;
      return { document: next, projection: projectionChanged ? projectSeedDesign(next, state.projection) : state.projection };
    });
    const actions: SeedDesignActions = {
      setActiveFeatureName: (name) => edit({ type: "select-feature", name }),
      addFeature: (name) => edit({ type: "add-feature", name }),
      removeFeature: (name) => edit({ type: "remove-feature", name }),
      renameFeature: (oldName, name) => edit({ type: "rename-feature", oldName, name }),
      updateDecision: (id, value) => edit({ type: "decision", id, value }),
      updateExtension: (id, enabled) => edit({ type: "extension", id, enabled }),
      updatePreset: (module, preset, version = 1) => edit({ type: "preset", module, preset, version }),
      toggleExcluded: (nodeId, owner, excluded) => edit({ type: "exclude", nodeId, owner, excluded }),
      toggleExample: (id, owner, included) => edit({ type: "example", id, owner, included }),
      setRootEnabled: (root, enabled) => edit({ type: "root", root, enabled }),
      setSourcePath: (path) => edit({ type: "source-path", path }),
      clearSelectionNotice: () => edit({ type: "dismiss-notice" }),
      reset: () => edit({ type: "reset" }),
    };
    return { document, projection: projectSeedDesign(document), actions };
  });
}
