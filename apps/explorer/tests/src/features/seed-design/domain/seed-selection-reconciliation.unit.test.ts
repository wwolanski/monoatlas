import { describe, expect, it } from "vitest";

import { reconcileSeedSelections } from "@explorer/features/seed-design/domain/seed-selection-reconciliation.js";

describe("reconcileSeedSelections", () => {
  const selection = {
    starters: true,
    excluded: [{ nodeId: "feature.file", owner: "orders" }],
    examples: [
      { id: "product-filters", owner: "orders" },
      { id: "inventory-reservation", owner: "orders" },
    ],
  };

  it("removes a selected product-filter example when shared state is disabled while preserving unrelated choices", () => {
    const result = reconcileSeedSelections({ extensions: { "ui-state": false } }, ["orders"], selection);

    expect(result.removed).toEqual(["Product filters"]);
    expect(result.selection).toEqual({
      starters: true,
      excluded: selection.excluded,
      examples: [{ id: "inventory-reservation", owner: "orders" }],
    });
  });

  it("removes the native example after switching shared state to an external engine", () => {
    const result = reconcileSeedSelections({
      extensions: { "ui-state": true },
      decisions: { "ui-state-engine": "custom", "ui-state-binding": "direct", "ui-state-access": "direct" },
    }, ["orders"], selection);

    expect(result.removed).toEqual(["Product filters"]);
    expect(result.selection.examples).toEqual([{ id: "inventory-reservation", owner: "orders" }]);
  });

  it("keeps examples selected for other features when resolving the active feature", () => {
    const otherFeatureSelection = { ...selection, examples: [{ id: "product-filters", owner: "billing" }] };
    const result = reconcileSeedSelections({ extensions: { "ui-state": false } }, ["orders"], otherFeatureSelection);

    expect(result.removed).toEqual([]);
    expect(result.selection).toBe(otherFeatureSelection);
  });

  it("preserves example choices while a feature name is temporarily invalid", () => {
    const invalidFeatureSelection = { starters: true, excluded: [], examples: [{ id: "product-filters", owner: "orders/invalid" }] };
    const result = reconcileSeedSelections({ extensions: { "ui-state": false } }, ["orders/invalid"], invalidFeatureSelection);

    expect(result.removed).toEqual([]);
    expect(result.selection).toBe(invalidFeatureSelection);
  });

  it("preserves explicitly excluded starter files when switching to the React engine", () => {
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
      starters: true,
      excluded: [
        { nodeId: "feature.file", owner: "orders" },
        { nodeId: model, owner: "orders" },
        { nodeId: selectors, owner: "orders" },
      ],
      examples: [{ id: "inventory-reservation", owner: "orders" }],
    };

    const result = reconcileSeedSelections(nextArchitecture, ["orders"], selected);

    expect(result.selection).toEqual({
      starters: true,
      excluded: selected.excluded,
      examples: selected.examples,
    });
    expect(result.removed).toEqual([]);
  });
});
