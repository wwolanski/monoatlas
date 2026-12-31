import { describe, expect, it } from "vitest";

import { createReferenceArchitecture, createSeedDesign, createSeedProject } from "@monoatlas/analyzer/architecture";

import { selectProjectTreeEntries } from "@web/features/architecture-explorer/ui/state/selectors/selectors.js";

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
    const expanded = reference.nodes.filter((node) => node.kind === "directory" && !state.collapsed.has(node.path));
    expect(expanded.map((node) => node.path).sort()).toEqual([
      "apps/storefront/source", "apps/storefront/source/features", "apps/storefront/source/features/billing",
    ]);
  });

  it("opens only the path to the active feature and keeps every other folder collapsed", () => {
    const project = createSeedProject(createSeedDesign({ featureNames: ["billing", "orders"], selection: { starters: true, excluded: [], examples: [] } }));
    const state = createArchitectureExplorerUIState("project:orders", selectProjectTreeEntries(project));
    expect(state.selectedPath).toBe("client/src/features/orders");
    expect(project.entries.filter((node) => node.kind === "directory" && !state.collapsed.has(node.path))
      .map((node) => node.path).sort()).toEqual([
      "client", "client/src", "client/src/features", "client/src/features/orders",
    ]);
    expect(state.collapsed.has(".monoatlas")).toBe(true);
    expect(state.collapsed.has("client/tests")).toBe(true);
    expect(state.collapsed.has("client/src/features/billing")).toBe(true);
  });

  it("expands app one level at a time while preserving explicit child toggles", () => {
    const project = createSeedProject(createSeedDesign({ featureNames: ["orders"], selection: { starters: true, excluded: [], examples: [] } }));
    const initial = createArchitectureExplorerUIState("project:orders", selectProjectTreeEntries(project));
    const app = "client/src/app";
    const providers = `${app}/providers`;
    const routes = `${app}/routes`;
    const opened = architectureExplorerUIReducer(initial, { type: "collapse/toggled", path: app });
    expect(opened.collapsed.has(app)).toBe(false);
    expect(opened.collapsed.has(providers)).toBe(true);
    expect(opened.collapsed.has(routes)).toBe(true);
    const childOpened = architectureExplorerUIReducer(opened, { type: "collapse/toggled", path: providers });
    expect(childOpened.collapsed.has(providers)).toBe(false);
    expect(childOpened.collapsed.has(routes)).toBe(true);
    const closed = architectureExplorerUIReducer(childOpened, { type: "collapse/toggled", path: app });
    const reopened = architectureExplorerUIReducer(closed, { type: "collapse/toggled", path: app });
    expect(reopened.collapsed.has(providers)).toBe(false);
    expect(reopened.collapsed.has(routes)).toBe(true);
  });

  it("collapses new folders without resetting user choices after a projection change", () => {
    const project = createSeedProject(createSeedDesign({ featureNames: ["orders"], selection: { starters: true, excluded: [], examples: [] } }));
    const initial = createArchitectureExplorerUIState("project:orders", selectProjectTreeEntries(project));
    const expanded = architectureExplorerUIReducer(initial, { type: "collapse/expanded-all" });
    const changed = createSeedProject(createSeedDesign({ featureNames: ["orders"], architecture: { extensions: { "ui-state": true } },
      selection: { starters: true, excluded: [], examples: [] } }));
    const next = architectureExplorerUIReducer(expanded, {
      type: "context/synchronized", scope: "project:orders", importSources: [], nodes: selectProjectTreeEntries(changed),
    });
    expect(next.collapsed.has("client/src/app")).toBe(false);
    expect(next.collapsed.has("client/src/features/orders/ui/state/store")).toBe(true);
    const collapsed = architectureExplorerUIReducer(next, { type: "collapse/collapsed-all", paths: [...next.directories] });
    const opened = architectureExplorerUIReducer(collapsed, { type: "collapse/toggled", path: "client" });
    expect(opened.collapsed.has("client")).toBe(false);
    expect(opened.collapsed.has("client/src")).toBe(true);
  });

  it("opens a folder and its immediate subfolders without opening deeper descendants or siblings", () => {
    const project = createSeedProject(createSeedDesign({ featureNames: ["orders"], architecture: { extensions: { "client-state": true } },
      selection: { starters: true, excluded: [], examples: [] } }));
    const initial = createArchitectureExplorerUIState("project:orders", selectProjectTreeEntries(project));
    const application = "client/src/features/orders/application";
    const next = architectureExplorerUIReducer(initial, { type: "collapse/expanded-children", path: application });
    expect(next.collapsed.has(application)).toBe(false);
    expect(next.collapsed.has(`${application}/state`)).toBe(false);
    expect(next.collapsed.has(`${application}/state/store`)).toBe(true);
    expect(next.collapsed.has("client/src/features/orders/ui")).toBe(true);
    expect(initial.collapsed.has(application)).toBe(true);
    const repeated = architectureExplorerUIReducer(next, { type: "collapse/expanded-children", path: application });
    expect(repeated.collapsed).toEqual(next.collapsed);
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
