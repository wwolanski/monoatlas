import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "@repoatlas/analyzer/architecture";
import { buildReferenceTree, filterReferenceTree } from "@web/features/architecture-explorer/ui/model/reference-tree.js";
import { selectProjectTreeEntries } from "@web/features/architecture-explorer/ui/state/selectors/selectors.js";

describe("project tree presentation", () => {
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
    expect(project.entries.some((entry) => entry.path.startsWith("e2e/"))).toBe(true);
    expect(project.entries.some((entry) => entry.path.startsWith("packages/"))).toBe(true);
  });

});
