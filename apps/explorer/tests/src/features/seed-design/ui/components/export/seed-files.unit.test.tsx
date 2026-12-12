import { Theme } from "@radix-ui/themes";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SeedFiles } from "@explorer/features/seed-design/ui/components/export/seed-files.js";

import type { RepositorySeedProject } from "@monoatlas/analyzer/architecture";

const project = {
  config: { workspaces: { client: { root: "apps/client" } } },
  entries: [
    { path: "apps/client/src/app/main.tsx", kind: "file", contentKind: "base", content: "createRoot();" },
    { path: "apps/client/src/features/inventory/ui/components/inventory.tsx", kind: "file", contentKind: "starter", content: "export function Inventory() {}" },
    { path: "apps/client/src/features/inventory/domain/examples/_reserve-stock.example.ts", kind: "file", contentKind: "example", exampleSet: "inventory-reservation", content: "export function reserveStock() {}" },
  ],
} as unknown as RepositorySeedProject;

describe("seed preview file labels", () => {
  it("shows the declared base, starter, and example kind for generated files", () => {
    render(<Theme><SeedFiles project={project} activeRoot="apps/client" initialPath="apps/client/src/app/main.tsx" /></Theme>);
    const group = screen.getByRole("radiogroup", { name: "Generated files" });

    for (const [path, contentKind] of [
      ["apps/client/src/app/main.tsx", "base"],
      ["apps/client/src/features/inventory/ui/components/inventory.tsx", "starter"],
      ["apps/client/src/features/inventory/domain/examples/_reserve-stock.example.ts", "example"],
    ]) {
      expect(within(group).getByLabelText(path)).toBeInTheDocument();
      const marker = group.querySelector(`[data-content-kind="${contentKind}"]`);
      expect(marker).toHaveTextContent(contentKind);
      expect(marker).toHaveAttribute("aria-label", `${contentKind} file`);
    }
  });
});
