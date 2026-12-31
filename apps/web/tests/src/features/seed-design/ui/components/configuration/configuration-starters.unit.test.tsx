import { createRepositoryDesign, createRepositorySeedProject, createSystemSeedDesign, createSystemSeedProject, readRepositoryDesign } from "@monoatlas/analyzer/architecture";
import { Theme } from "@radix-ui/themes";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { useStore } from "zustand";
import { describe, expect, it, vi } from "vitest";

import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import { createSeedDocument } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import { addRepositoryApplication, addRepositoryPackage, updateRepositoryUnits } from "@web/features/seed-design/domain/repository-draft.js";
import { RepositorySeed } from "@web/features/seed-design/ui/components/configuration/repository-seed.js";
import { repositoryModelConfig } from "../../../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

type SeedDesignStore = ReturnType<typeof createSeedDesignStore>;

function RepositorySeedPanel({ store, onLoadSystem = () => {} }: { store: SeedDesignStore; onLoadSystem?: () => void }): ReactElement {
  const state = useStore(store);
  return <Theme><RepositorySeed config={state.repository.config} activeClient={state.repository.clientEditable ? state.projection.project : null}
    seedProject={state.repository.seedProject} seedError={state.repository.seedError}
    activeApplicationId={state.repository.activeApplicationId} activeFeatureName={state.document.activeFeatureName}
    onEdit={state.repositoryActions.editClientSeed} onLoadSystem={onLoadSystem} /></Theme>;
}

function createStarterSeedDesignStore() {
  const document = createSeedDocument();
  return createSeedDesignStore({ ...document, selection: { ...document.selection, starters: true } });
}

describe("repository seed view", () => {
  it("honors an older file exclusion and clears it when the storage starter is selected", () => {
    const store = createSeedDesignStore();
    store.getState().actions.toggleExcluded("feature.storage-file", "orders", true);
    render(<RepositorySeedPanel store={store} />);
    const storage = screen.getByRole("checkbox", { name: "Include storage starter for orders" });
    expect(storage).not.toBeChecked();
    fireEvent.click(storage);
    expect(storage).toBeChecked();
    expect(store.getState().projection.project.entries.some((entry) => entry.nodeId === "feature.storage-file")).toBe(true);
    expect(store.getState().document.selection.excluded).toEqual([]);
  });

  it("keeps feature storage selectable when global starter files are disabled", () => {
    const store = createStarterSeedDesignStore();
    render(<RepositorySeedPanel store={store} />);

    const storage = screen.getByRole("checkbox", { name: "Include storage starter for orders" });
    expect(storage).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "Include neutral starter files" }));
    expect(storage).not.toBeChecked();
    fireEvent.click(storage);

    expect(storage).toBeChecked();
    expect(store.getState().projection.project.entries.some((entry) => entry.path === "client/src/features/orders/infrastructure/storage/storage.ts")).toBe(true);
    expect(store.getState().projection.project.entries.some((entry) => entry.path === "client/src/features/orders/ui/components/greeting-form.tsx")).toBe(false);
    expect(store.getState().document.selection.storage).toEqual([{ owner: "orders", enabled: true }]);
  });

  it("keeps starter selections in the Seed view and restores saved choices when toggled", () => {
    const store = createStarterSeedDesignStore();
    const reference = store.getState().projection.project.references[0];
    const starterFiles = reference.nodes.filter((node) => node.seedSelection === "file" && node.contentKind === "starter");
    const excludedStarter = starterFiles[0];
    const includedStarter = starterFiles[1];
    const area = reference.nodes.find((node) => node.seedSelection === "area");
    if (!excludedStarter || !includedStarter || !area) throw new Error("The seed design needs two starter files and a structural area.");

    store.getState().actions.toggleExcluded(excludedStarter.nodeId, excludedStarter.owner, true);
    render(<RepositorySeedPanel store={store} />);
    const excludedCheckbox = screen.getByRole("checkbox", { name: `Include starter file ${excludedStarter.path}` });
    const includedCheckbox = screen.getByRole("checkbox", { name: `Include starter file ${includedStarter.path}` });
    const areaCheckbox = screen.getByRole("checkbox", { name: `Include starter ${area.path}` });
    expect(screen.getByRole("heading", { name: "Repository seed" })).toBeInTheDocument();
    expect(excludedCheckbox).not.toBeChecked();
    expect(includedCheckbox).toBeChecked();

    fireEvent.click(screen.getByRole("checkbox", { name: "Include neutral starter files" }));
    expect(screen.getByText("Starter files are off globally. Saved per-file choices return when you turn them back on.")).toBeInTheDocument();
    expect(excludedCheckbox).toBeDisabled();
    expect(includedCheckbox).toBeDisabled();
    expect(areaCheckbox).toBeEnabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "Include neutral starter files" }));
    expect(excludedCheckbox).not.toBeChecked();
    expect(includedCheckbox).toBeChecked();
    expect(store.getState().repository.config.applications.client.scaffolding?.selection).toBeDefined();
  });

  it("shows server and package output when the repository has no React application", () => {
    const config = addRepositoryPackage(readRepositoryDesign(createRepositoryDesign(repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["jobs"] }],
      packages: [], unmanaged: [] }))), "contracts-ui", "contracts");
    createRepositorySeedProject(createRepositoryDesign(config));
    const store = createSeedDesignStore();
    store.getState().repositoryActions.importText(JSON.stringify(config));

    const onLoadSystem = vi.fn();
    render(<RepositorySeedPanel store={store} onLoadSystem={onLoadSystem} />);

    expect(screen.getByRole("heading", { name: "Repository seed" })).toBeInTheDocument();
    expect(screen.getByText("api")).toBeInTheDocument();
    expect(screen.getByText("contracts-ui")).toBeInTheDocument();
    expect(screen.getByText(/Repository seed is ready with/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace design with POS/WMS full-system example" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "React application recipe" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Replace design with POS/WMS full-system example" }));
    expect(onLoadSystem).toHaveBeenCalledOnce();
  });

  it("does not offer local application recipes for the full-system template", () => {
    const system = createSystemSeedProject(createSystemSeedDesign()).config;
    const store = createSeedDesignStore();
    store.getState().repositoryActions.importText(JSON.stringify(system));

    render(<RepositorySeedPanel store={store} />);

    expect(screen.queryByRole("combobox", { name: "React application recipe" })).not.toBeInTheDocument();
  });

  it("targets the selected client application and preserves other owners and the tree selection", () => {
    const store = createStarterSeedDesignStore();
    const original = store.getState().repository.config;
    const withAdmin = updateRepositoryUnits(addRepositoryApplication(original, "admin", "react-client"), "admin", ["billing"]);
    const withServer = updateRepositoryUnits(addRepositoryApplication(withAdmin, "api", "node-server"), "api", ["jobs"]);
    const withPackage = addRepositoryPackage(withServer, "contracts", "contracts");
    store.getState().repositoryActions.importText(JSON.stringify(withPackage));
    const selectedPath = withPackage.workspaces.api.root;
    store.getState().repositoryActions.selectPath(selectedPath);

    render(<RepositorySeedPanel store={store} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Seed target application" }), { target: { value: "admin" } });
    fireEvent.change(screen.getByRole("combobox", { name: "React application recipe" }), { target: { value: "warehouse-management@1" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply application recipe" }));

    const result = store.getState().repository;
    expect(result.config.applications.client.units).toEqual(original.applications.client.units);
    expect(result.config.applications.api).toEqual(withPackage.applications.api);
    expect(result.config.packages.contracts).toEqual(withPackage.packages.contracts);
    expect(result.config.applications.admin.units).toEqual(["inventory"]);
    expect(result.selectedPath).toBe(selectedPath);
  });
});
