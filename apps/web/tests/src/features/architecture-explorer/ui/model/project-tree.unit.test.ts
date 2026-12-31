import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "@monoatlas/analyzer/architecture";
import { buildReferenceTree, filterReferenceTree } from "@web/features/architecture-explorer/ui/model/reference-tree.js";
import { selectActiveReference, selectArchitectureExplorerSelection, selectProjectTreeEntries, selectTreeSource } from "@web/features/architecture-explorer/ui/state/selectors/selectors.js";
import { createArchitectureExplorerUIState } from "@web/features/architecture-explorer/ui/state/store/store.js";

describe("project tree presentation", () => {
  it("recovers the inspector after relocation and still inspects excluded reference nodes", () => {
    const initial = createSeedProject(createSeedDesign({ featureNames: ["orders"] }));
    const state = createArchitectureExplorerUIState("project:orders", initial.references[0].nodes);
    const project = createSeedProject(createSeedDesign({ featureNames: ["orders"], applications: { shop: { kind: "react-client", root: "apps/shop" } },
      selection: { excluded: [{ nodeId: "feature.storage-file", owner: "orders" }] } }));
    const reference = project.references[0];
    const relocated = selectArchitectureExplorerSelection(state, project, "orders", reference);
    expect(relocated.selected?.path).toBe("apps/shop/src/features/orders");
    expect(relocated.referenceNode).toBe(relocated.selectedReference?.nodes.find((node) => node.role === "feature"));
    const excluded = reference.nodes.find((node) => node.nodeId === "feature.storage-file")!;
    const overlay = selectArchitectureExplorerSelection({ ...state, treeView: "reference", selectedPath: excluded.path }, project, "orders", reference);
    expect(overlay.selectedEntry).toBeUndefined();
    expect(overlay.referenceNode).toBe(excluded);
    expect(overlay.selected).toBe(excluded);
    const seed = selectArchitectureExplorerSelection({ ...state, treeView: "project", selectedPath: excluded.path }, project, "orders", reference);
    expect(seed.selectedEntry?.path).toBe("apps/shop/src/features/orders");
  });

  it("uses the resolved entries as the tree and keeps view filtering out of the design", () => {
    const design = createSeedDesign({ featureNames: ["orders", "billing"], paths: { packages: "packages" },
      selection: { starters: true, excluded: [], examples: [] } });
    const project = createSeedProject(design);
    const sourceEntries = structuredClone(project.entries);
    const tree = buildReferenceTree(selectProjectTreeEntries(project));
    const filtered = filterReferenceTree(tree, "query-with-no-match");
    const flattenPaths = (nodes: ReturnType<typeof buildReferenceTree>): string[] => nodes.flatMap((node) => [node.path, ...flattenPaths(node.children)]);

    expect(flattenPaths(filtered)).toEqual([]);
    expect(project.entries).toEqual(sourceEntries);
    expect(new Set(project.entries.map((entry) => entry.owner).filter(Boolean))).toEqual(new Set(["repository", "orders", "billing"]));
    expect(project.entries.some((entry) => entry.path.startsWith("client/tests/e2e/"))).toBe(true);
    expect(project.entries.some((entry) => entry.path.startsWith("packages/"))).toBe(false);
  });

  it("keeps the architecture contract distinct from the exact seed output", () => {
    const project = createSeedProject(createSeedDesign({ architecture: { blueprint: "feature-layered", extensions: { "ui-state": true } }, featureNames: ["orders"],
      selection: { starters: false, excluded: [], examples: [{ id: "product-filters", owner: "orders" }] } }));
    const entries = selectProjectTreeEntries(project);
    const reference = project.references[0];
    const output = selectTreeSource("project", entries, reference);
    const contract = selectTreeSource("reference", entries, reference);
    const baseFile = contract.find((node) => node.contentKind === "base" && node.kind === "file");
    const uiStateBoundary = contract.find((node) => node.nodeId === "feature.ui-state");

    expect(output.map(({ path }) => path)).toEqual(project.entries.map(({ path }) => path));
    expect(baseFile?.required).toBe(true);
    expect(uiStateBoundary?.kind).toBe("directory");
    expect(output.some((node) => node.contentKind === "starter")).toBe(false);
    expect([...new Set(output.filter((node) => node.contentKind === "example").map((node) => node.exampleSet))]).toEqual(["product-filters"]);
    expect(contract.some((node) => node.contentKind === "starter" || node.contentKind === "example")).toBe(false);
  });

  it("keeps optional declared boundaries in the architecture tree when the seed omits empty folders", () => {
    const project = createSeedProject(createSeedDesign({
      featureNames: ["orders", "billing"],
      architecture: {
        extensions: { "ui-state": true },
        decisions: { "ui-hooks": "directory" },
        features: {
          orders: { extensions: { "ui-state": true }, decisions: { "ui-hooks": "directory", "ui-state-engine": "zustand", "ui-state-binding": "direct" } },
          billing: { extensions: { "ui-state": true }, decisions: { "ui-hooks": "directory", "ui-state-engine": "zustand", "ui-state-binding": "hooks" } },
        },
      },
    }));
    const reference = selectActiveReference(project, "orders");
    expect(reference).toBeDefined();
    const contract = selectTreeSource("reference", selectProjectTreeEntries(project), reference);

    expect(project.entries.some((entry) => entry.path === "client/src/features/orders/ui/hooks")).toBe(false);
    expect(contract).toContainEqual(expect.objectContaining({
      nodeId: "feature.ui-hooks", owner: "orders", path: "client/src/features/orders/ui/hooks",
    }));
  });

});
