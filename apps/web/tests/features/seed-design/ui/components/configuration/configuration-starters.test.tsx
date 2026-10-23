import { fireEvent, render, screen } from "@testing-library/react";
import { Theme } from "@radix-ui/themes";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { useStore } from "zustand";
import { describe, expect, it } from "vitest";

import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { Configuration } from "@web/features/seed-design/ui/components/configuration/configuration-panel.js";

type SeedDesignStore = ReturnType<typeof createSeedDesignStore>;

const noop = (): void => {};

function StarterSelection({ store }: { store: SeedDesignStore }): ReactElement {
  const state = useStore(store);
  const reference = state.projection.project.references.find((candidate) => candidate.nodes.some((node) => node.seedSelection === "file" && node.contentKind === "starter"));
  if (!reference) throw new Error("The seed design needs a feature reference with starter files.");

  const props: ConfigurationProps = {
    featureNames: state.document.featureNames,
    featureName: state.document.activeFeatureName,
    setFeatureName: noop,
    selectFeatureName: noop,
    addFeature: noop,
    removeFeature: noop,
    options: state.document.configuration.options,
    reference,
    project: state.projection.project,
    applications: state.document.applications,
    paths: state.document.paths,
    selection: state.document.selection,
    toggleExcluded: state.actions.toggleExcluded,
    toggleExample: state.actions.toggleExample,
    setStartersIncluded: state.actions.setStartersIncluded,
    setApplicationIdentity: noop,
    setApplicationRoot: noop,
    setClientTesting: noop,
    setClientTestingEnabled: noop,
    setRootEnabled: noop,
    updateDecision: noop,
    updateExtension: noop,
    updatePreset: noop,
    applySeedPreset: noop,
    valid: true,
    reset: noop,
  };

  return <Theme><Configuration {...props} /></Theme>;
}

describe("configuration starter selection", () => {
  it("temporarily disables file controls globally and restores saved per-file choices when enabled", () => {
    const store = createSeedDesignStore();
    const reference = store.getState().projection.project.references.find((candidate) => candidate.nodes.some((node) => node.seedSelection === "file" && node.contentKind === "starter"));
    if (!reference) throw new Error("The seed design needs a feature reference with starter files.");
    const starterFiles = reference.nodes.filter((node) => node.seedSelection === "file" && node.contentKind === "starter");
    const excludedStarter = starterFiles[0];
    const includedStarter = starterFiles[1];
    const area = reference.nodes.find((node) => node.seedSelection === "area");
    if (!excludedStarter || !includedStarter || !area) throw new Error("The seed design needs two starter files and a structural area.");

    store.getState().actions.toggleExcluded(excludedStarter.nodeId, excludedStarter.owner, true);
    render(<StarterSelection store={store} />);
    const excludedCheckbox = screen.getByRole("checkbox", { name: `Include starter file ${excludedStarter.path}` });
    const includedCheckbox = screen.getByRole("checkbox", { name: `Include starter file ${includedStarter.path}` });
    const areaCheckbox = screen.getByRole("checkbox", { name: `Include starter ${area.path}` });
    expect(excludedCheckbox).not.toBeChecked();
    expect(includedCheckbox).toBeChecked();

    fireEvent.click(screen.getByRole("checkbox", { name: "Include neutral starter files" }));
    expect(screen.getByText("Starter files are off globally. Saved per-file choices return when you turn them back on.")).toBeInTheDocument();
    expect(excludedCheckbox).not.toBeChecked();
    expect(excludedCheckbox).toBeDisabled();
    expect(includedCheckbox).not.toBeChecked();
    expect(includedCheckbox).toBeDisabled();
    expect(areaCheckbox).toBeChecked();
    expect(areaCheckbox).toBeEnabled();
    expect(store.getState().document.selection.excluded).toContainEqual({ nodeId: excludedStarter.nodeId, owner: excludedStarter.owner });

    fireEvent.click(screen.getByRole("checkbox", { name: "Include neutral starter files" }));
    expect(excludedCheckbox).not.toBeChecked();
    expect(excludedCheckbox).toBeEnabled();
    expect(includedCheckbox).toBeChecked();
    expect(includedCheckbox).toBeEnabled();
    expect(areaCheckbox).toBeChecked();
    expect(areaCheckbox).toBeEnabled();
  });

  it("keeps all starter selection on Project and the repository preset on Seed", async () => {
    const store = createSeedDesignStore();
    const user = userEvent.setup();
    render(<StarterSelection store={store} />);

    expect(screen.getByRole("heading", { name: "Starter files" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Include neutral starter files" })).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox", { name: /^Include starter / }).length).toBeGreaterThan(1);
    expect(screen.getAllByRole("checkbox", { name: /^Include starter file / }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("combobox", { name: "Repository seed preset" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Seed" }));
    expect(screen.getByRole("combobox", { name: "Repository seed preset" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Example content" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Include neutral starter files" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /^Include starter file / })).not.toBeInTheDocument();
  });
});
