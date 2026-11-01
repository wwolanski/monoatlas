import { renderPackageBlueprint } from "@repoatlas/analyzer/architecture";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RepositoryPackageEditor } from "@web/features/seed-design/ui/components/repository/repository-package-editor.js";

describe("repository package editing", () => {
  it("creates a complete declared browser blueprint when changing responsibility and preserves dependency policy", () => {
    const original = renderPackageBlueprint({ name: "@example/money", blueprint: "pure", distribution: "publishable", examples: false });
    const save = vi.fn();
    render(<RepositoryPackageEditor value={{ workspaceId: "money", name: "@example/money", capabilities: original.capabilities,
      contract: original.contract, policy: { ...original.policy, allowedDependencies: ["@example/contracts"] } }} onSave={save} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Package responsibility" }), { target: { value: "browser" } });
    expect(screen.getByText(/replaces public entries and capabilities/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save package policy" }));
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      capabilities: ["browser"], contract: { kind: "browser", entries: { ".": { source: "src/index.ts", capabilities: ["browser"], kind: "runtime" } } },
      policy: { allowedDependencies: ["@example/contracts"] },
    });
  });
});
