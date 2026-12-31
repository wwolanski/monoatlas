import { describe, expect, it } from "vitest";

import { resolveArchitecturePath } from "#src/features/architecture/domain/node-inspection.js";
import { validateArchitectureCatalog } from "#src/features/architecture/domain/validate-catalog.js";
import { architectureConfigSchema, architectureDecisionCatalog, createReferenceArchitecture, createSeedDesign, createSeedProject, getArchitectureOptions } from "#src/public/architecture.js";
import { mutableFixture } from "#tests/support/mutable-fixture.js";

describe("UI state action organization", () => {
  it.each(["react", "zustand", "custom"].flatMap((engine) => ["colocated", "directory"].flatMap((selectors) =>
    ["colocated", "directory"].map((actions) => ({ engine, selectors, actions })))))("composes $engine with $selectors selectors and $actions actions", ({ engine, selectors, actions }) => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "ui-state": true }, layers: { ui: "ui" },
      decisions: { "ui-state-engine": engine, "ui-state-selectors": selectors, "ui-state-actions": actions },
    } });
    const prefix = "src/features/orders/ui/state";
    const actionNode = reference.nodes.find((node) => node.path === `${prefix}/actions`);
    expect(Boolean(actionNode)).toBe(actions === "directory");
    expect(reference.nodes.some((node) => node.path === `${prefix}/selectors`)).toBe(selectors === "directory");
    const resolvedAction = resolveArchitecturePath(reference, `${prefix}/actions/edit-draft.ts`, "file");
    expect({
      role: actionNode?.role,
      module: actionNode?.module,
      owner: actionNode?.owner,
      required: actionNode?.required,
      responsibility: actionNode?.responsibility,
      statePolicy: actionNode?.statePolicy && {
        responsibility: actionNode.statePolicy.responsibility,
        engine: actionNode.statePolicy.engine,
      },
      resolutionKind: resolvedAction.kind,
      resolutionMatchesNode: resolvedAction.node === actionNode,
    }).toEqual(actions === "directory" ? {
      role: "ui", module: "ui-state", owner: "orders", required: false,
      responsibility: "Funkcje odpowiedzialne za aktualizację stanu", statePolicy: { responsibility: "action", engine },
      resolutionKind: "within-boundary", resolutionMatchesNode: true,
    } : {
      role: undefined, module: undefined, owner: undefined, required: undefined, responsibility: undefined, statePolicy: undefined,
      resolutionKind: "unrecognized", resolutionMatchesNode: false,
    });
  });

  it("keeps action layout feature scoped and independent of its write policy and preset", () => {
    const architecture = { extensions: { "ui-state": true }, decisions: { "ui-state-actions": "colocated" },
      features: { orders: { presets: { "ui-state": { preset: "encapsulated", version: 2 } }, decisions: { "ui-state-actions": "directory" } } } };
    const orders = createReferenceArchitecture({ featureName: "orders", architecture });
    const billing = createReferenceArchitecture({ featureName: "billing", architecture });
    expect(orders.nodes.some((node) => node.path.endsWith("/state/actions"))).toBe(true);
    expect(billing.nodes.some((node) => node.path.endsWith("/state/actions"))).toBe(false);
    const store = orders.nodes.find((node) => node.nodeId === "feature.ui-state");
    const options = getArchitectureOptions(orders, store!, { featureName: "orders" }).decisions.find((entry) => entry.id === "ui-state-actions");
    expect(options).toMatchObject({ module: "ui-state", scope: "feature", affects: ["ui-state"] });
    expect(options!.options.map(({ value, available }) => ({ value, available }))).toEqual([
      { value: "colocated", available: true }, { value: "directory", available: true },
    ]);
    const direct = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "ui-state": true },
      decisions: { "ui-state-engine": "zustand", "ui-state-access": "direct", "ui-state-actions": "directory" } } });
    expect(direct.nodes.find((node) => node.stateRole === "action")!.statePolicy!.writes).toBe("direct");
  });

  it("requires enabled UI state and declares both layout choices in the schema", () => {
    expect(() => createReferenceArchitecture({ architecture: { decisions: { "ui-state-actions": "directory" } } })).toThrow(/ui-state/);
    expect(architectureConfigSchema).toHaveProperty("properties.decisions.properties.ui-state-actions.enum", ["colocated", "directory", null]);
    const reference = createReferenceArchitecture();
    const feature = reference.nodes.find((node) => node.role === "feature");
    const options = getArchitectureOptions(reference, feature!).decisions.find((entry) => entry.id === "ui-state-actions");
    expect(options!.options.every((option) => !option.available && option.requires.includes("ui-state"))).toBe(true);
  });
});

describe("catalog-owned folder responsibilities", () => {
  it("preserves educational descriptions in references and seed projections", () => {
    const project = createSeedProject(createSeedDesign({ featureNames: ["orders"], selection: { starters: true }, architecture: {
      extensions: { "ui-state": true }, decisions: { "ui-state-actions": "directory", "ui-state-selectors": "directory" },
    } }));
    const expected = {
      store: "Tworzy magazyn i przechowuje aktualny stan",
      selectors: "Czyste funkcje wybierające dane ze stanu",
      actions: "Funkcje odpowiedzialne za aktualizację stanu",
      hooks: "Łączy mechanizmy Reacta ze store’em i udostępnia wygodne API komponentom",
      components: "Wyświetla dane i obsługuje interakcje",
    };
    for (const [folder, responsibility] of Object.entries(expected)) {
      const node = project.references[0].nodes.find((entry) => entry.owner === "orders" && entry.path.endsWith(`/${folder}`));
      expect(node!.responsibility).toBe(responsibility);
      expect(project.entries.find((entry) => entry.path === node!.path)!.responsibility).toBe(responsibility);
    }
  });

  it.each(["", "   ", 123, null])("rejects invalid educational metadata: %s", (responsibility) => {
    const catalog = mutableFixture(architectureDecisionCatalog);
    Object.assign(catalog.extensions["ui-state"].nodes[0], { responsibility });
    expect(() => validateArchitectureCatalog(catalog)).toThrow(/responsibility must be a non-empty string/);
  });
});
