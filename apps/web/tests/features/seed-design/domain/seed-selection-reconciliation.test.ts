import { describe, expect, it } from "vitest";

import { reconcileSeedSelections } from "@web/features/seed-design/domain/seed-selection-reconciliation.js";

describe("reconcileSeedSelections", () => {
  const selection = {
    excluded: [{ nodeId: "feature.file", owner: "orders" }],
    examples: [
      { id: "react-ui-state", owner: "orders" },
      { id: "inventory-reservation", owner: "orders" },
    ],
  };

  it("removes a selected native example when shared state is disabled while preserving unrelated choices", () => {
    const result = reconcileSeedSelections({ extensions: { "ui-state": false } }, ["orders"], selection);

    expect(result.removed).toEqual(["Shared React UI state"]);
    expect(result.selection).toEqual({
      excluded: selection.excluded,
      examples: [{ id: "inventory-reservation", owner: "orders" }],
    });
  });

  it("removes the native example after switching shared state to an external engine", () => {
    const result = reconcileSeedSelections({
      extensions: { "ui-state": true },
      decisions: { "ui-state-engine": "custom", "ui-state-binding": "direct", "ui-state-access": "direct" },
    }, ["orders"], selection);

    expect(result.removed).toEqual(["Shared React UI state"]);
    expect(result.selection.examples).toEqual([{ id: "inventory-reservation", owner: "orders" }]);
  });

  it("keeps examples selected for other features when resolving the active feature", () => {
    const otherFeatureSelection = { ...selection, examples: [{ id: "react-ui-state", owner: "billing" }] };
    const result = reconcileSeedSelections({ extensions: { "ui-state": false } }, ["orders"], otherFeatureSelection);

    expect(result.removed).toEqual([]);
    expect(result.selection).toBe(otherFeatureSelection);
  });

  it("preserves example choices while a feature name is temporarily invalid", () => {
    const invalidFeatureSelection = { excluded: [], examples: [{ id: "react-ui-state", owner: "orders/invalid" }] };
    const result = reconcileSeedSelections({ extensions: { "ui-state": false } }, ["orders/invalid"], invalidFeatureSelection);

    expect(result.removed).toEqual([]);
    expect(result.selection).toBe(invalidFeatureSelection);
  });

  it("re-includes only model and active selector starters newly required by the React engine", () => {
    const previousArchitecture = {
      extensions: { "ui-state": true },
      features: { orders: { decisions: {
        "ui-state-engine": "custom",
        "ui-state-binding": "direct",
        "ui-state-access": "direct",
        "ui-state-selectors": "directory",
      } } },
    } as const;
    const nextArchitecture = {
      extensions: { "ui-state": true },
      features: { orders: { decisions: {
        "ui-state-engine": "react",
        "ui-state-binding": "hooks",
        "ui-state-access": "actions",
        "ui-state-selectors": "directory",
      } } },
    } as const;
    const model = "feature.ui-state.definition";
    const selectors = "feature.ui-selectors-directory";
    const selected = {
      excluded: [
        { nodeId: "feature.file", owner: "orders" },
        { nodeId: model, owner: "orders" },
        { nodeId: selectors, owner: "orders" },
      ],
      examples: [{ id: "inventory-reservation", owner: "orders" }],
    };

    const result = reconcileSeedSelections(nextArchitecture, ["orders"], selected, previousArchitecture);

    expect(result.selection).toEqual({
      excluded: [{ nodeId: "feature.file", owner: "orders" }],
      examples: selected.examples,
    });
    expect(result.required).toHaveLength(2);
    expect(result.required.map(({ label }) => label)).toContain("src/features/orders/ui/state/store/state.ts (orders)");
    expect(result.required.map(({ label }) => label)).toContain("src/features/orders/ui/state/selectors/selectors.ts (orders)");
    expect(result.required.every(({ reason }) => reason.includes("native React UI-state seed"))).toBe(true);
  });
});
