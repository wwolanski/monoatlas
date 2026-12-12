import { architectureDecisionCatalog as catalog } from "@monoatlas/analyzer/architecture";
import { describe, expect, it } from "vitest";

import { createSeedDesignStore } from "@explorer/features/seed-design/application/state/store/seed-design-store.js";
import { describeSeedEdit } from "@explorer/features/seed-design/ui/model/seed-edit-presentation.js";

describe("seed edit presentation", () => {
  it("identifies the explicit engine choice when dependent options are reconciled in the same edit", () => {
    const store = createSeedDesignStore();
    const actions = store.getState().actions;
    actions.updateDecision("ui-state-engine", "custom");
    actions.updateDecision("ui-state-binding", "direct");
    actions.updateDecision("ui-state-access", "direct");
    const previous = store.getState().projection;
    actions.updateDecision("ui-state-engine", "react");
    const { lastChange, projection } = store.getState();
    expect(lastChange?.before).toBe(previous);
    expect(lastChange?.after).toBe(projection);
    expect(lastChange?.command).toEqual({ type: "decision", id: "ui-state-engine", value: "react" });
    expect(describeSeedEdit(lastChange)).toEqual({
      label: "Shared UI state implementation", owner: "orders", identity: catalog.decisions["ui-state-engine"].identity,
      summary: "Custom external store → React reducer + context",
    });
    expect(projection.design.architecture.features.orders.decisions["ui-state-binding"]).toBe("hooks");
    expect(projection.design.architecture.features.orders.decisions["ui-state-access"]).toBe("actions");
  });

  it("retains the source owner and previous values after switching feature", () => {
    const store = createSeedDesignStore();
    const actions = store.getState().actions;
    actions.addFeature("billing");
    actions.setActiveFeatureName("orders");
    actions.updateDecision("ui-local-state", "components-and-hooks");
    const edit = store.getState().lastChange;
    actions.setActiveFeatureName("billing");
    expect(store.getState().lastChange).toBe(edit);
    expect(describeSeedEdit(edit)).toMatchObject({ label: "React local state policy", owner: "orders", summary: "Components only → Components + presentation hooks" });
  });

  it("uses the last valid projection as the previous value after an invalid draft", () => {
    const store = createSeedDesignStore();
    const actions = store.getState().actions;
    actions.setApplicationRoot("../invalid");
    expect(store.getState().projection.error).not.toBeNull();
    actions.setApplicationRoot("frontend");
    expect(describeSeedEdit(store.getState().lastChange)).toMatchObject({ label: "Application root", summary: "client → frontend" });
  });
});
