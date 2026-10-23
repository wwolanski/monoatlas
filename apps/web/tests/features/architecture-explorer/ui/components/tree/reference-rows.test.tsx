import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ReferenceTreeNode } from "@web/features/architecture-explorer/ui/model/reference-tree.types.js";
import { ReferenceRows } from "@web/features/architecture-explorer/ui/components/tree/reference-rows.js";
import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";

const exampleSet = "product-filters";
const example = catalog.examples[exampleSet];
const nodes: ReferenceTreeNode[] = [
  { nodeId: "base.file", owner: "orders", contentKind: "base", path: "src/features/orders/model.ts", kind: "file", role: "domain", description: "Required domain model.", open: false, required: true, rules: [], coverage: "guidance", children: [] },
  { nodeId: "starter.file", owner: "orders", contentKind: "starter", path: "src/features/orders/ui/view.tsx", kind: "file", role: "ui", description: "Optional view template.", open: false, required: false, rules: [], coverage: "guidance", children: [] },
  { nodeId: "example.file", owner: "orders", contentKind: "example", exampleSet, path: `src/features/orders/_${exampleSet}.view.example.tsx`, kind: "file", role: "ui", description: "Optional example view.", open: false, required: false, rules: [], coverage: "guidance", children: [] },
];

describe("architecture tree content markers", () => {
  it("labels required base files, optional starters, and colors example origin and suffix from catalog identity", () => {
    render(<ReferenceRows nodes={nodes} collapsed={new Set()} toggle={vi.fn()} selected="" select={vi.fn()} searching={false}
      feedback={{ source: nodes, entries: nodes, flashes: new Map(), removed: new Set(), unread: new Set(), revision: 0, acknowledge: vi.fn() }}
      importProjection={null} importSourcePath={null} importSources={new Set()} toggleImportSource={vi.fn()} />);

    expect(screen.getByText("base")).toHaveAttribute("aria-label", "Required base file");
    expect(screen.getByText("starter")).toHaveAttribute("title", "Optional neutral starter file");
    expect(screen.getByText(`example · ${example.label}`).closest(".example-marker")).toHaveAttribute("data-color", example.identity.color);
    expect(screen.getByText(".example")).toHaveAttribute("data-color", example.identity.color);
  });
});
