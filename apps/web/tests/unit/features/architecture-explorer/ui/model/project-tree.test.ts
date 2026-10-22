import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "@repoatlas/analyzer/architecture";
import { buildReferenceTree, filterReferenceTree } from "@web/features/architecture-explorer/ui/model/reference-tree.js";
import { selectArchitectureExplorerSelection, selectProjectTreeEntries } from "@web/features/architecture-explorer/ui/state/selectors/selectors.js";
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
    const overlay = selectArchitectureExplorerSelection({ ...state, selectedPath: excluded.path }, project, "orders", reference);
    expect(overlay.selectedEntry).toBeUndefined();
    expect(overlay.referenceNode).toBe(excluded);
    expect(overlay.selected).toBe(excluded);
  });

  it("uses the resolved entries as the tree and keeps view filtering out of the design", () => {
    const design = createSeedDesign({ featureNames: ["orders", "billing"], paths: { packages: "packages" } });
    const project = createSeedProject(design);
    const sourceEntries = structuredClone(project.entries);
    const tree = buildReferenceTree(selectProjectTreeEntries(project));
    const filtered = filterReferenceTree(tree, "query-with-no-match");
    const flattenPaths = (nodes: ReturnType<typeof buildReferenceTree>): string[] => nodes.flatMap((node) => [node.path, ...flattenPaths(node.children)]);

    expect(flattenPaths(filtered)).toEqual([]);
    expect(project.entries).toEqual(sourceEntries);
    expect(new Set(project.entries.map((entry) => entry.owner))).toEqual(new Set(["repository", "orders", "billing"]));
    expect(project.entries.some((entry) => entry.path.startsWith("client/tests/e2e/"))).toBe(true);
    expect(project.entries.some((entry) => entry.path.startsWith("packages/"))).toBe(true);
  });

});
