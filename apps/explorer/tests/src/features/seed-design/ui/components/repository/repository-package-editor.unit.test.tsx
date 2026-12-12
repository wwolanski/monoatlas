import { renderPackageBlueprint, type RepositoryPackage } from "@monoatlas/analyzer/architecture";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RepositoryPackageEditor } from "@explorer/features/seed-design/ui/components/repository/repository-package-editor.js";

describe("repository package editing", () => {
  it("saves package identity, responsibility and distribution from Project", () => {
    const original = renderPackageBlueprint({ name: "@example/money", blueprint: "pure", distribution: "publishable", examples: false });
    const save = vi.fn<(value: RepositoryPackage) => void>();
    render(<RepositoryPackageEditor value={{ workspaceId: "money", name: "@example/money", capabilities: original.capabilities,
      contract: original.contract, policy: { ...original.policy, allowedDependencies: ["@example/contracts"] } }} section="project" onSave={save} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Package responsibility" }), { target: { value: "browser" } });
    expect(screen.getByText(/replaces public entries and default runtimes/)).toBeTruthy();
    expect(screen.getByText("src/index.ts")).toBeVisible();
    expect(screen.getByText("Browser")).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Distribution" }), { target: { value: "source" } });
    fireEvent.click(screen.getByRole("button", { name: "Save package" }));
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      capabilities: ["browser"], contract: { kind: "browser", distribution: "source", entries: { ".": { source: "src/index.ts", capabilities: ["browser"], kind: "runtime" } } },
      policy: { allowedDependencies: ["@example/contracts"] },
    });
  });

  it("saves runtimes and allowed dependencies independently from Project", () => {
    const original = renderPackageBlueprint({ name: "@example/money", blueprint: "pure", distribution: "publishable", examples: false });
    const save = vi.fn<(value: RepositoryPackage) => void>();
    render(<RepositoryPackageEditor value={{ workspaceId: "money", name: "@example/money", capabilities: original.capabilities,
      contract: original.contract, policy: { ...original.policy, allowedDependencies: ["@example/contracts"] } }} section="dependencies" onSave={save} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Development tools" }));
    fireEvent.change(screen.getByPlaceholderText("@example/contracts, @example/core"), { target: { value: "@example/contracts, @example/core" } });
    fireEvent.click(screen.getByRole("button", { name: "Save dependencies and runtimes" }));
    expect(save).toHaveBeenCalledOnce();
    const saved = save.mock.calls[0]?.[0];
    expect(saved).toMatchObject({ name: "@example/money", contract: original.contract,
      policy: { allowedDependencies: ["@example/contracts", "@example/core"] } });
    expect(saved?.capabilities).toContain("tooling");
    expect(screen.queryByRole("textbox", { name: "Package name" })).toBeNull();
  });
});
