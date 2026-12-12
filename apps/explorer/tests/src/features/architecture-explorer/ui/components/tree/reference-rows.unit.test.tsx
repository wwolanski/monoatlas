import { Theme } from "@radix-ui/themes";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ReferenceTreeNode } from "@explorer/features/architecture-explorer/ui/model/reference-tree.types.js";
import { ReferenceRows } from "@explorer/features/architecture-explorer/ui/components/tree/reference-rows.js";
import { catalog } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";
import { createReferenceArchitecture } from "@monoatlas/analyzer/architecture";

const exampleSet = "product-filters";
const example = catalog.examples[exampleSet];
const nodes: ReferenceTreeNode[] = [
  { nodeId: "base.file", owner: "orders", contentKind: "base", technical: true, path: "src/features/orders/model.ts", kind: "file", role: "domain", description: "Required domain model.", open: false, required: true, rules: [], coverage: "guidance", children: [] },
  { nodeId: "starter.file", owner: "orders", contentKind: "starter", path: "src/features/orders/ui/view.tsx", kind: "file", role: "ui", description: "Optional view template.", open: false, required: false, rules: [], coverage: "guidance", children: [] },
  { nodeId: "example.file", owner: "orders", contentKind: "example", exampleSet, path: `src/features/orders/_${exampleSet}.view.example.tsx`, kind: "file", role: "ui", description: "Optional example view.", open: false, required: false, rules: [], coverage: "guidance", children: [] },
];

describe("architecture tree content markers", () => {
  it("shows the core-authored responsibility beside each educational folder", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "directory", "ui-state-actions": "directory" },
    } });
    const folders: ReferenceTreeNode[] = reference.nodes.filter((node) => node.owner === "orders" && node.kind === "directory" && node.responsibility)
      .map((node) => ({ ...node, children: [] }));
    render(<ReferenceRows nodes={folders} collapsed={new Set()} toggle={vi.fn()} expandChildren={vi.fn()} selected="" select={vi.fn()} searching={false}
      feedback={{ source: folders, entries: folders, flashes: new Map(), removed: new Set(), unread: new Set(), revision: 0, acknowledge: vi.fn() }}
      importProjection={null} importSourcePath={null} importSources={new Set()} toggleImportSource={vi.fn()} />, { wrapper: Theme });

    for (const folder of folders) {
      const button = screen.getByRole("button", { name: `Inspect ${folder.path}` });
      const explanation = within(button).getByText(folder.responsibility ?? "");
      expect(explanation).toHaveAttribute("title", folder.responsibility);
      expect(explanation.closest("button")).toBe(button);
    }
  });

  it("labels required base files, optional starters, and colors example origin and suffix from catalog identity", () => {
    render(<ReferenceRows nodes={nodes} collapsed={new Set()} toggle={vi.fn()} expandChildren={vi.fn()} selected="" select={vi.fn()} searching={false}
      feedback={{ source: nodes, entries: nodes, flashes: new Map(), removed: new Set(), unread: new Set(), revision: 0, acknowledge: vi.fn() }}
      importProjection={null} importSourcePath={null} importSources={new Set()} toggleImportSource={vi.fn()} />, { wrapper: Theme });

    expect(screen.getByText("base")).toHaveAttribute("aria-label", "Required base file");
    expect(screen.getByText("starter")).toHaveAttribute("title", "Optional neutral starter file");
    expect(screen.getByTestId("example-marker")).toHaveAttribute("data-color", example.identity.color);
    expect(screen.getByText(".example")).toHaveAttribute("data-color", example.identity.color);
  });
});
