import { createPortableArchitecture, renderPackageBlueprint, type RepositoryPackage } from "@monoatlas/analyzer/architecture";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RepositoryPackageEditor } from "@web/features/seed-design/ui/components/repository/repository-package-editor.js";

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

  it("edits source lint without losing a feature's workflow selection", () => {
    const portable = createPortableArchitecture({ "workflow-state": true }, { "workflow-engine": "xstate" });
    const original = renderPackageBlueprint({ name: "@example/shop", blueprint: "pure", distribution: "source", examples: false,
      policy: { enabled: true, layout: "feature-layered", features: { orders: { portsAndAdapters: false, portsAndAdaptersLayout: null, portable } } } });
    const save = vi.fn<(value: RepositoryPackage) => void>();
    render(<RepositoryPackageEditor value={{ workspaceId: "shop", name: "@example/shop", ...original }} section="project" onSave={save} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Lint package sources" }));
    fireEvent.click(screen.getByRole("button", { name: "Save package" }));
    expect(save.mock.calls[0]?.[0].policy).toMatchObject({ enabled: true, sourceLint: false, features: { orders: { portable } } });
  });

  it("saves independent feature layouts without changing public entries", () => {
    const original = renderPackageBlueprint({ name: "@example/shop", blueprint: "pure", distribution: "publishable", examples: false });
    const save = vi.fn<(value: RepositoryPackage) => void>();
    const view = render(<RepositoryPackageEditor value={{ workspaceId: "shop", name: "@example/shop", ...original }} section="project" onSave={save} />);
    fireEvent.change(screen.getByLabelText("Package architecture layout"), { target: { value: "feature-layered" } });
    fireEvent.change(screen.getByLabelText("Feature names"), { target: { value: "orders, pricing" } });
    fireEvent.change(screen.getByLabelText("Ports and adapters for orders"), { target: { value: "directional" } });
    fireEvent.click(screen.getByRole("button", { name: "Save package" }));
    expect(save.mock.calls[0]?.[0]).toMatchObject({ contract: original.contract, policy: { layout: "feature-layered",
      layers: { application: "src/features/{feature}/application" }, features: {
        orders: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" },
        pricing: { portsAndAdapters: false, portsAndAdaptersLayout: null },
      } } });
    const saved = save.mock.calls[0]?.[0];
    if (!saved) throw new Error("Missing package save");
    view.rerender(<RepositoryPackageEditor value={structuredClone(saved)} section="project" onSave={save} />);
    expect(screen.getByRole("button", { name: "Save package" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByLabelText("Ports and adapters for orders"), { target: { value: "flat" } });
    fireEvent.click(screen.getByRole("button", { name: "Save package" }));
    expect(save.mock.calls[1]?.[0].policy.features?.orders?.portsAndAdaptersLayout).toBe("flat");
  });

  it("round trips feature-relative public entries for feature-layered packages", () => {
    const original = renderPackageBlueprint({ name: "@example/shop", blueprint: "pure", distribution: "publishable", examples: false });
    const save = vi.fn<(value: RepositoryPackage) => void>();
    const view = render(<RepositoryPackageEditor value={{ workspaceId: "shop", name: "@example/shop", ...original }} section="project" onSave={save} />);
    fireEvent.change(screen.getByLabelText("Package architecture layout"), { target: { value: "feature-layered" } });
    fireEvent.change(screen.getByLabelText("Feature names"), { target: { value: "orders" } });
    fireEvent.change(screen.getByLabelText("Public entries for orders"), { target: { value: "api.ts," } });
    expect(screen.getByLabelText("Public entries for orders")).toHaveValue("api.ts,");
    fireEvent.change(screen.getByLabelText("Public entries for orders"), { target: { value: "api.ts, model.ts" } });
    fireEvent.change(screen.getByLabelText("Ports and adapters for orders"), { target: { value: "directional" } });
    fireEvent.click(screen.getByRole("button", { name: "Save package" }));
    expect(save.mock.calls[0]?.[0].policy).toMatchObject({ layout: "feature-layered", features: {
      orders: { publicEntries: ["api.ts", "model.ts"], portsAndAdapters: true, portsAndAdaptersLayout: "directional" },
    } });
    const saved = save.mock.calls[0]?.[0];
    if (!saved) throw new Error("Missing package save");
    view.rerender(<RepositoryPackageEditor value={structuredClone(saved)} section="project" onSave={save} />);
    expect(screen.getByLabelText("Public entries for orders")).toHaveValue("api.ts, model.ts");
    expect(screen.getByRole("button", { name: "Save package" }).hasAttribute("disabled")).toBe(true);
  });

  it("round trips package ports and adapters layout and clears it when disabled", () => {
    const original = renderPackageBlueprint({ name: "@example/money", blueprint: "pure", distribution: "publishable", examples: false });
    const save = vi.fn<(value: RepositoryPackage) => void>();
    const value = { workspaceId: "money", name: "@example/money", capabilities: original.capabilities, contract: original.contract,
      policy: { ...original.policy, portsAndAdapters: false, portsAndAdaptersLayout: null } } satisfies RepositoryPackage;
    const view = render(<RepositoryPackageEditor value={value} section="project" onSave={save} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Package architecture layout" }), { target: { value: "layered" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Enable ports and adapters" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Ports and adapters layout" }), { target: { value: "directional" } });
    fireEvent.click(screen.getByRole("button", { name: "Save package" }));
    expect(save.mock.calls[0]?.[0].policy).toMatchObject({ enabled: true, layout: "layered", portsAndAdapters: true, portsAndAdaptersLayout: "directional" });

    view.rerender(<RepositoryPackageEditor value={{ ...value, policy: { ...value.policy, portsAndAdapters: true, portsAndAdaptersLayout: "directional" } }} section="project" onSave={save} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Enable ports and adapters" }));
    fireEvent.click(screen.getByRole("button", { name: "Save package" }));
    expect(save.mock.calls[1]?.[0].policy).toMatchObject({ portsAndAdapters: false, portsAndAdaptersLayout: null });
  });
});
