import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "@repoatlas/analyzer/architecture";
import { buildReferenceTree, filterReferenceTree } from "@web/features/structure/domain/reference-tree.js";
import { seedDesignCommand } from "@web/features/structure/domain/seed-command.js";

describe("web seed projection", () => {
  it("uses the resolved entries as the tree and keeps view filtering out of the design", () => {
    const design = createSeedDesign({ featureNames: ["orders", "billing"], paths: { packages: "packages" } });
    const project = createSeedProject(design);
    const sourceEntries = structuredClone(project.entries);
    const tree = buildReferenceTree(project.entries.map((entry) => ({ ...entry, provenance: [...entry.provenance] })));
    const filtered = filterReferenceTree(tree, "query-with-no-match");
    const flattenPaths = (nodes: ReturnType<typeof buildReferenceTree>): string[] => nodes.flatMap((node) => [node.path, ...flattenPaths(node.children)]);

    expect(flattenPaths(filtered)).toEqual([]);
    expect(project.entries).toEqual(sourceEntries);
    expect(new Set(project.entries.map((entry) => entry.owner))).toEqual(new Set(["repository", "orders", "billing"]));
    expect(project.entries.some((entry) => entry.path.startsWith("e2e/"))).toBe(true);
    expect(project.entries.some((entry) => entry.path.startsWith("packages/"))).toBe(true);
  });

  it("keeps optional exclusions and example selection in the design without leaking across feature owners", () => {
    const design = createSeedDesign({
      featureNames: ["orders", "billing"],
      selection: {
        excluded: [{ nodeId: "feature.storage-file", owner: "orders" }],
        examples: [{ id: "inventory-reservation", owner: "billing" }],
      },
    });
    const project = createSeedProject(design);

    expect(design.selection.excluded).toEqual([{ nodeId: "feature.storage-file", owner: "orders" }]);
    expect(design.selection.examples).toEqual([{ id: "inventory-reservation", owner: "billing" }]);
    expect(project.entries.some((entry) => entry.owner === "orders" && entry.nodeId === "feature.storage-file")).toBe(false);
    const selectedExamples = project.entries.filter((entry) => entry.contentKind === "example" && entry.templateId !== "seed.runtime.react-vite");
    expect(selectedExamples.some((entry) => entry.owner === "billing")).toBe(true);
    expect(selectedExamples.some((entry) => entry.owner === "orders")).toBe(false);
    expect(project.entries.some((entry) => entry.owner === "orders" && entry.templateId === "seed.runtime.react-vite")).toBe(true);
  });

  it("copies a complete, round-trippable JSON design through a dry-run command", () => {
    const design = createSeedDesign({
      featureNames: ["billing-demo_1"],
      paths: { packages: "workspace/packages", tests: "tests" },
      selection: {
        excluded: [{ nodeId: "feature.storage-file", owner: "billing-demo_1" }],
        examples: [{ id: "inventory-reservation", owner: "billing-demo_1" }],
      },
    });
    const command = seedDesignCommand(design, "preview");
    const json = command.split("\n").slice(1, -1).join("\n");

    expect(command).toContain("repoatlas seed --design - --dry-run <<'REPOATLAS_DESIGN'");
    expect(JSON.parse(json)).toEqual(design);
    expect(command).toContain('"workspace/packages"');
    expect(command).toContain('"inventory-reservation"');
  });

  it("creates complete file contents from the shared project entries", () => {
    const project = createSeedProject(createSeedDesign({ featureNames: ["orders"] }));
    const populatedFiles = project.entries.filter((entry) => entry.kind === "file" && entry.content !== undefined);

    expect(populatedFiles.length).toBeGreaterThan(0);
    expect(populatedFiles.every((entry) => typeof entry.content === "string")).toBe(true);
    expect(project.entries.some((entry) => entry.technical && entry.content !== undefined)).toBe(true);
  });
});
