import { createStore, type StoreApi } from "zustand/vanilla";

import type { SeedDesignActions, SeedDesignState } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { editSeedDesign } from "@web/features/seed-design/application/use-cases/edit-seed-design.js";
import { createSeedDocument, projectSeedDesign } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import type { SeedDocument, SeedEdit } from "@web/features/seed-design/domain/seed-document.types.js";

/** A mounted editor owns one store; neither React nor a process-wide singleton owns the document. */
export function createSeedDesignStore(initialDocument?: SeedDocument): StoreApi<SeedDesignState> {
  return createStore<SeedDesignState>()((set) => {
    const document = initialDocument ?? createSeedDocument();
    const edit = (command: SeedEdit): void => set((state) => {
      const next = editSeedDesign(state.document, command);
      if (next === state.document) return state;
      const projectionChanged = next.configuration !== state.document.configuration || next.featureNames !== state.document.featureNames ||
        next.selection !== state.document.selection || next.applications !== state.document.applications || next.paths !== state.document.paths;
      const projection = projectionChanged ? projectSeedDesign(next, state.projection) : state.projection;
      return { document: next, projection,
        lastChange: projectionChanged ? { command, owner: state.document.activeFeatureName, before: state.projection, after: projection } : state.lastChange };
    });
    const actions: SeedDesignActions = {
      setActiveFeatureName: (name) => edit({ type: "select-feature", name }),
      addFeature: (name) => edit({ type: "add-feature", name }),
      removeFeature: (name) => edit({ type: "remove-feature", name }),
      renameFeature: (oldName, name) => edit({ type: "rename-feature", oldName, name }),
      updateDecision: (id, value) => edit({ type: "decision", id, value }),
      updateExtension: (id, enabled, owner) => edit({ type: "extension", id, enabled, ...(owner === undefined ? {} : { owner }) }),
      updatePreset: (module, preset, version = 1) => edit({ type: "preset", module, preset, version }),
      applySeedPreset: (id) => edit({ type: "seed-preset", id }),
      toggleExcluded: (nodeId, owner, excluded) => edit({ type: "exclude", nodeId, owner, excluded }),
      toggleExample: (id, owner, included) => edit({ type: "example", id, owner, included }),
      setStartersIncluded: (included) => edit({ type: "starters", included }),
      setRootEnabled: (root, enabled) => edit({ type: "root", root, enabled }),
      setApplicationIdentity: (id) => edit({ type: "application-identity", id }),
      setApplicationRoot: (root) => edit({ type: "application-root", root }),
      setClientTesting: (key, value) => edit({ type: "client-testing", key, value }),
      setClientTestingEnabled: (enabled) => edit({ type: "client-testing-enabled", enabled }),
      clearSelectionNotice: () => edit({ type: "dismiss-notice" }),
      reset: () => edit({ type: "reset" }),
    };
    return { document, projection: projectSeedDesign(document), lastChange: null, actions };
  });
}
