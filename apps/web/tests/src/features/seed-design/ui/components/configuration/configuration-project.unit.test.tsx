import { Theme } from "@radix-ui/themes";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import { Configuration } from "@web/features/seed-design/ui/components/configuration/configuration-panel.js";
import { ConfigurationProject } from "@web/features/seed-design/ui/components/configuration/configuration-project.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";

const noop = (): void => {};

type Store = ReturnType<typeof createSeedDesignStore>;

function projectProps(state: ReturnType<Store["getState"]>, selectedFeaturePath: string | undefined, onSelectFeaturePath: (path: string) => void): ConfigurationProps {
  return {
    featureNames: state.document.featureNames,
    featureName: state.document.activeFeatureName,
    setFeatureName: noop,
    selectFeatureName: noop,
    addFeature: noop,
    removeFeature: noop,
    options: state.document.configuration.options,
    reference: state.projection.project.references[0],
    project: state.projection.project,
    applications: state.document.applications,
    paths: state.document.paths,
    selection: state.document.selection,
    toggleExcluded: state.actions.toggleExcluded,
    toggleExample: state.actions.toggleExample,
    setStartersIncluded: state.actions.setStartersIncluded,
    setFeatureStorageIncluded: state.actions.setFeatureStorageIncluded,
    setApplicationIdentity: noop,
    setApplicationRoot: noop,
    setClientTesting: noop,
    setClientTestingEnabled: noop,
    setRootEnabled: noop,
    updateDecision: state.actions.updateDecision,
    updateExtension: state.actions.updateExtension,
    updatePreset: state.actions.updatePreset,
    applySeedPreset: state.actions.applySeedPreset,
    valid: true,
    reset: state.actions.reset,
    selectedFeaturePath,
    onSelectFeaturePath,
  };
}

function ConfigurationNameHarness({ state }: { state: ReturnType<Store["getState"]> }): ReactElement {
  const [featureName, setFeatureName] = useState(state.document.activeFeatureName);
  const application = Object.values(state.document.applications)[0];
  const [selectedFeaturePath, setSelectedFeaturePath] = useState<string | undefined>();
  const onSelectFeaturePath = (path: string): void => setSelectedFeaturePath(path === application.root ? undefined : path);
  return <Theme><Configuration {...projectProps(state, selectedFeaturePath, onSelectFeaturePath)} featureName={featureName} setFeatureName={setFeatureName} selectFeatureName={setFeatureName} /></Theme>;
}

describe("React client Project features", () => {
  it("opens a selected feature, returns to the list at the application root, and exits detail when the tree selects the root", async () => {
    const state = createSeedDesignStore().getState();
    const feature = state.projection.project.references.flatMap((reference) => reference.nodes).find((node) => node.role === "feature");
    if (!feature) throw new Error("Expected the default client seed to contain a feature.");
    const selectPath = vi.fn();
    const { rerender } = render(<Theme><ConfigurationProject {...projectProps(state, undefined, selectPath)} /></Theme>);

    fireEvent.click(document.querySelector(`[data-unit-path="${feature.path}"]`) as HTMLButtonElement);
    expect(selectPath).toHaveBeenCalledWith(feature.path);
    expect(screen.getByText("Feature name")).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "All features" }));

    fireEvent.click(screen.getByRole("button", { name: "All features" }));
    expect(selectPath).toHaveBeenLastCalledWith(state.document.applications[Object.keys(state.document.applications)[0]].root);
    expect(screen.getByRole("heading", { name: /Features/ })).toBeInTheDocument();
    expect(document.activeElement).toBe(document.querySelector(`[data-unit-path="${feature.path}"]`));

    rerender(<Theme><ConfigurationProject {...projectProps(state, feature.path, selectPath)} /></Theme>);
    expect(screen.getByText("Feature name")).toBeInTheDocument();
    rerender(<Theme><ConfigurationProject {...projectProps(state, undefined, selectPath)} /></Theme>);
    await waitFor(() => expect(screen.queryByText("Feature name")).not.toBeInTheDocument());
  });

  it("keeps an invalid edited feature name available to correct after changing tabs", async () => {
    const state = createSeedDesignStore().getState();
    render(<ConfigurationNameHarness state={state} />);
    fireEvent.click(screen.getByRole("button", { name: "Project" }));

    const feature = state.projection.project.references.flatMap((reference) => reference.nodes).find((node) => node.role === "feature");
    if (!feature) throw new Error("Expected the default client seed to contain a feature.");
    fireEvent.click(document.querySelector(`[data-unit-path="${feature.path}"]`) as HTMLButtonElement);

    const featureName = screen.getByLabelText("Feature name");
    fireEvent.change(featureName, { target: { value: "broken name" } });
    fireEvent.blur(featureName);
    fireEvent.click(screen.getByRole("button", { name: "UI" }));
    fireEvent.click(screen.getByRole("button", { name: "Project" }));

    await waitFor(() => expect(screen.getByLabelText("Feature name")).toHaveValue("broken name"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Start with a letter");
  });
});
