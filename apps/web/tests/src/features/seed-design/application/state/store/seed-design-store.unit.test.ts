import { describe, expect, it } from "vitest";

import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import { createSeedDocument } from "@web/features/seed-design/application/use-cases/project-seed-design.js";

function createStarterSeedDesignStore() {
  const document = createSeedDocument();
  return createSeedDesignStore({ ...document, selection: { ...document.selection, starters: true } });
}

describe("seed document session", () => {
  it("keeps neutral starter files out of the default project until explicitly selected", () => {
    const state = createSeedDesignStore().getState();
    expect(state.document.selection.starters).toBe(false);
    expect(state.projection.project.entries.some((entry) => entry.contentKind === "starter")).toBe(false);
  });

  it("renames the application and derives source, feature and test paths while preserving selections", () => {
    const store = createStarterSeedDesignStore();
    const actions = store.getState().actions;
    expect(store.getState().document.applications.client.root).toBe("client");
    expect(store.getState().projection.design.paths.source).toBe("client/src");
    actions.toggleExcluded("feature.storage-file", "orders", true);
    actions.toggleExample("inventory-reservation", "orders", true);

    actions.setApplicationIdentity("storefront");
    for (const root of ["frontend", "web", "apps/customer", "src"]) {
      actions.setApplicationRoot(root);
      const { document, projection } = store.getState();
      expect(projection.error).toBeNull();
      expect(projection.design.applications.storefront.root).toBe(root);
      expect(projection.design.paths).toMatchObject({ source: `${root}/src`, features: `${root}/src/features`, tests: `${root}/tests` });
      expect(projection.project.entries.some((entry) => entry.path === `${root}/src/app/main.ts`)).toBe(true);
      expect(projection.project.entries.some((entry) => entry.path.startsWith(`${root}/tests/src/features/orders/`) && entry.path.endsWith(".unit.test.tsx"))).toBe(true);
      expect(projection.project.entries.some((entry) => entry.nodeId === "feature.storage-file")).toBe(false);
      expect(projection.design.selection).toEqual(document.selection);
      expect(projection.design.selection.examples).toEqual([{ id: "inventory-reservation", owner: "orders" }]);
    }
    actions.reset();
    expect(store.getState().document.applications.client.root).toBe("client");
  });

  it("keeps invalid application roots editable, retains the preview and recovers on correction", () => {
    const store = createSeedDesignStore();
    const actions = store.getState().actions;
    const original = store.getState().projection;
    for (const root of ["", "../src", "/src", "client//src", "packages"]) {
      actions.setRootEnabled("packages", true);
      const previous = store.getState().projection;
      actions.setApplicationRoot(root);
      expect(store.getState().document.applications.client.root).toBe(root);
      expect(store.getState().projection.error).toEqual(expect.any(String));
      expect(store.getState().projection.project).toBe(previous.project);
    }
    actions.setApplicationRoot("web");
    expect(store.getState().projection.error).toBeNull();
    expect(store.getState().projection.project).not.toBe(original.project);
    expect(store.getState().projection.design.paths.source).toBe("web/src");
  });

  it("commits a renamed feature, its configuration, selections and projection in one notification", () => {
    const store = createSeedDesignStore();
    const actions = store.getState().actions;
    actions.updateDecision("ui-hooks", "directory");
    actions.toggleExcluded("feature.storage-file", "orders", true);
    actions.toggleExample("inventory-reservation", "orders", true);
    const snapshots: ReturnType<typeof store.getState>[] = [];
    const unsubscribe = store.subscribe((state) => snapshots.push(state));

    actions.renameFeature("orders", "billing");
    unsubscribe();

    expect(snapshots).toHaveLength(1);
    const { document, projection } = snapshots[0];
    expect(document.featureNames).toEqual(["billing"]);
    expect(document.activeFeatureName).toBe("billing");
    expect(document.configuration.featureConfigurations).toEqual({ billing: { presets: {}, decisions: { "ui-hooks": "directory" } } });
    expect(document.selection.excluded).toEqual([{ nodeId: "feature.storage-file", owner: "billing" }]);
    expect(document.selection.examples).toEqual([{ id: "inventory-reservation", owner: "billing" }]);
    expect(projection.error).toBeNull();
    expect(projection.design.featureNames).toEqual(["billing"]);
    expect(projection.project.entries.some((entry) => entry.owner === "orders")).toBe(false);
  });

  it("keeps the last valid project during an invalid edit and recovers on correction", () => {
    const store = createSeedDesignStore();
    const original = store.getState().projection;
    store.getState().actions.renameFeature("orders", "invalid name");
    const invalid = store.getState();
    expect(invalid.document.featureNames).toEqual(["invalid name"]);
    expect(invalid.projection.error).toEqual(expect.any(String));
    expect(invalid.projection.project).toBe(original.project);
    expect(invalid.projection.design).toBe(original.design);

    invalid.actions.renameFeature("invalid name", "billing");
    expect(store.getState().projection.error).toBeNull();
    expect(store.getState().projection.design.featureNames).toEqual(["billing"]);
  });

  it("removes only the deleted owner's selections and local choices", () => {
    const store = createStarterSeedDesignStore();
    const actions = store.getState().actions;
    actions.toggleExcluded("feature.storage-file", "orders", true);
    actions.addFeature("billing");
    actions.updateDecision("ui-model", "directory");
    actions.toggleExample("inventory-reservation", "billing", true);
    actions.removeFeature("billing");
    const { document, projection } = store.getState();
    expect(document.activeFeatureName).toBe("orders");
    expect(document.configuration.featureConfigurations).toEqual({});
    expect(document.selection).toEqual({ starters: true, excluded: [{ nodeId: "feature.storage-file", owner: "orders" }], examples: [] });
    expect(projection.design.featureNames).toEqual(["orders"]);
    actions.removeFeature("orders");
    expect(store.getState().document.featureNames).toEqual(["orders"]);
  });

  it("isolates editor instances, keeps actions stable and resets the complete document", () => {
    const first = createSeedDesignStore();
    const second = createSeedDesignStore();
    const actions = first.getState().actions;
    actions.addFeature("billing");
    actions.setRootEnabled("packages", true);
    actions.updateExtension("client-state", true);
    expect(second.getState().document.featureNames).toEqual(["orders"]);
    expect(second.getState().document.paths.packages).toBeNull();
    actions.reset();
    expect(first.getState().document).toEqual(second.getState().document);
    expect(first.getState().actions).toBe(actions);
    expect(first.getState().projection.error).toBeNull();
  });

  it("preserves both owners' choices when a rename conflicts with an existing feature", () => {
    const store = createSeedDesignStore();
    const actions = store.getState().actions;
    actions.updateDecision("ui-hooks", "directory");
    actions.addFeature("billing");
    actions.updateDecision("ui-model", "directory");
    actions.toggleExcluded("feature.storage-file", "orders", true);
    const before = store.getState();

    actions.renameFeature("orders", "billing");
    const after = store.getState();
    expect(after.document.featureNames).toBe(before.document.featureNames);
    expect(after.document.configuration).toBe(before.document.configuration);
    expect(after.document.selection).toBe(before.document.selection);
    expect(after.document.selectionNotice).toContain('"billing" is already in use');
    expect(after.projection).toBe(before.projection);
    actions.renameFeature("orders", "inventory");
    expect(store.getState().document.selectionNotice).toBeNull();
    expect(store.getState().document.configuration.featureConfigurations.inventory).toEqual(before.document.configuration.featureConfigurations.orders);
  });

  it("keeps local choices recoverable when a draft name is reserved", () => {
    const store = createSeedDesignStore();
    const actions = store.getState().actions;
    actions.updateDecision("ui-hooks", "directory");
    actions.renameFeature("orders", "__proto__");
    expect(store.getState().projection.error).toEqual(expect.any(String));
    expect(Object.getPrototypeOf(store.getState().document.configuration.featureConfigurations)).toBe(Object.prototype);
    actions.renameFeature("__proto__", "billing");
    expect(store.getState().document.configuration.featureConfigurations.billing.decisions["ui-hooks"]).toBe("directory");
    expect(store.getState().projection.error).toBeNull();
  });

  it("disables Vitest without removing browser journeys and restores the full catalog defaults", () => {
    const store = createStarterSeedDesignStore();
    const actions = store.getState().actions;
    actions.setClientTestingEnabled(false);

    const disabled = store.getState();
    expect(disabled.document.applications.client.testing).toBeNull();
    expect(disabled.projection.design.applications.client.testing).toBeNull();
    expect(disabled.projection.project.entries.some((entry) => entry.path === "client/vitest.config.js")).toBe(false);
    expect(disabled.projection.project.entries.some((entry) => entry.path.startsWith("client/tests/e2e/"))).toBe(true);

    actions.setClientTestingEnabled(true);
    const enabled = store.getState();
    expect(enabled.document.applications.client.testing).toEqual({
      runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "v8",
    });
    expect(enabled.projection.project.entries.some((entry) => entry.path === "client/vitest.config.js")).toBe(true);
    expect(enabled.projection.project.entries.some((entry) => entry.path.startsWith("client/tests/e2e/"))).toBe(true);
  });

  it("keeps an authored Vitest suite in the primary gate when disabling the React seed", () => {
    const store = createStarterSeedDesignStore();
    const { actions, repositoryActions } = store.getState();
    const result = repositoryActions.edit((config) => {
      const system = config.testingSystem!;
      const generated = system.suites.find((suite) => suite.id === "client-unit")!;
      const custom = { ...generated, id: "client-pricing", files: { include: ["client/tests/pricing/**/*.unit.test.ts"], exclude: [] } };
      return { ...config, testingSystem: { ...system, suites: [custom, ...system.suites],
        gates: system.gates.map((gate) => ({ ...gate, requiredSuites: [{ suite: custom.id, variants: ["default"] }, ...gate.requiredSuites] })),
      } };
    });
    expect(result).toBeNull();
    actions.setApplicationIdentity("storefront");
    actions.setClientTestingEnabled(false);
    const system = store.getState().repository.config.testingSystem!;
    expect(system.suites.map(({ id }) => id)).toContain("client-pricing");
    expect(system.suites.map(({ id }) => id)).not.toContain("client-unit");
    expect(system.gates[0].requiredSuites.map(({ suite }) => suite)).toContain("client-pricing");
  });

  it("turns neutral starter content off and on without changing architecture or selected examples", () => {
    const store = createStarterSeedDesignStore();
    const actions = store.getState().actions;
    const initial = store.getState();
    const initialStarter = initial.projection.project.entries.find((entry) => entry.contentKind === "starter");
    expect(initial.document.selection.starters).toBe(true);
    expect(initialStarter).toBeDefined();
    actions.updateExtension("ui-state", true);
    actions.toggleExample("product-filters", "orders", true);

    const withExample = store.getState();
    const architecture = withExample.projection.design.architecture;
    const starterPath = withExample.projection.project.entries.find((entry) => entry.contentKind === "starter")?.path;
    expect(starterPath).toBeDefined();
    expect(withExample.projection.project.entries.some((entry) => entry.exampleSet === "product-filters")).toBe(true);
    actions.setStartersIncluded(false);

    const withoutStarters = store.getState();
    expect(withoutStarters.document.selection.starters).toBe(false);
    expect(withoutStarters.projection.design.architecture).toEqual(architecture);
    expect(withoutStarters.projection.project.entries.some((entry) => entry.contentKind === "starter")).toBe(false);
    expect(withoutStarters.projection.project.entries.some((entry) => entry.exampleSet === "product-filters")).toBe(true);
    expect(withoutStarters.document.selection.examples).toEqual([{ id: "product-filters", owner: "orders" }]);

    actions.setStartersIncluded(true);
    expect(store.getState().projection.project.entries.some((entry) => entry.path === starterPath)).toBe(true);
  });

  it("rejects invalid additions without publishing a new snapshot and preserves projection on feature selection", () => {
    const store = createSeedDesignStore();
    const initial = store.getState();
    for (const name of ["orders", "repository", "__proto__", "feature-template", "invalid name"]) initial.actions.addFeature(name);
    expect(store.getState()).toBe(initial);
    initial.actions.addFeature("billing");
    const project = store.getState().projection;
    initial.actions.setActiveFeatureName("orders");
    expect(store.getState().projection).toBe(project);
  });
});
