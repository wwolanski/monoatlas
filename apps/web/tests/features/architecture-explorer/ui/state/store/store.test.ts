import { describe, expect, it } from "vitest";

import { createReferenceArchitecture } from "@repoatlas/analyzer/architecture";

import {
  architectureExplorerUIReducer,
  createArchitectureExplorerUIState,
} from "@web/features/architecture-explorer/ui/state/store/store.js";

describe("architecture explorer UI state", () => {
  it("toggles collapsed paths immutably", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const initial = createArchitectureExplorerUIState("project:orders", reference.nodes);
    const next = architectureExplorerUIReducer(initial, { type: "collapse/toggled", path: "src/app" });

    expect(initial.collapsed.has("src/app")).toBe(true);
    expect(next.collapsed).not.toBe(initial.collapsed);
    expect(next.collapsed.has("src/app")).toBe(false);
  });

  it("initializes selection and collapsed roots from resolved roles at any source path", () => {
    const reference = createReferenceArchitecture({ featureName: "billing", paths: { source: "apps/storefront/source" } });
    const state = createArchitectureExplorerUIState("project:billing", reference.nodes);
    expect(state.selectedPath).toBe("apps/storefront/source/features/billing");
    expect(state.selectedOwner).toBe("billing");
    expect([...state.collapsed].sort()).toEqual(["apps/storefront/source/app", "apps/storefront/source/shared"]);
  });

  it("clears an import source when the view or source scope changes", () => {
    const initial = createArchitectureExplorerUIState("project:orders");
    const withSource = architectureExplorerUIReducer(initial, {
      type: "import-source/toggled", path: "src/features/orders", scope: "project:orders",
    });
    const changedView = architectureExplorerUIReducer(withSource, {
      type: "view/changed", value: "reference", scope: "reference:orders",
    });

    expect(changedView.treeView).toBe("reference");
    expect(changedView.importSource).toBeNull();
  });

  it("forgets sources removed by a capability change or feature switch", () => {
    const initial = createArchitectureExplorerUIState("reference:orders");
    const withSource = architectureExplorerUIReducer(initial, {
      type: "import-source/toggled", path: "src/features/orders/ui", scope: "reference:orders",
    });
    const sourceRemoved = architectureExplorerUIReducer(withSource, {
      type: "context/synchronized", scope: "reference:orders", importSources: [],
    });
    const featureChanged = architectureExplorerUIReducer(sourceRemoved, {
      type: "context/synchronized", scope: "reference:billing", importSources: ["src/features/orders/ui"],
    });
    const featureReturned = architectureExplorerUIReducer(featureChanged, {
      type: "context/synchronized", scope: "reference:orders", importSources: ["src/features/orders/ui"],
    });

    expect(sourceRemoved.importSource).toBeNull();
    expect(featureChanged.importSource).toBeNull();
    expect(featureReturned.importSource).toBeNull();
  });
});
