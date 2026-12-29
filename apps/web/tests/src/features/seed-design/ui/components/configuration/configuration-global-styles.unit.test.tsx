import { Theme } from "@radix-ui/themes";
import { fireEvent, render, screen } from "@testing-library/react";
import { useStore } from "zustand";
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { Configuration } from "@web/features/seed-design/ui/components/configuration/configuration-panel.js";

const noop = (): void => {};
type Store = ReturnType<typeof createSeedDesignStore>;

function ConfigurationHarness({ store }: { store: Store }): ReactElement {
  const state = useStore(store);
  const props: ConfigurationProps = {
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
  };
  return <Theme><Configuration {...props} /></Theme>;
}

describe("global styles configuration", () => {
  it("renders and updates the repository switch and single/split organization choices", () => {
    vi.stubGlobal("ResizeObserver", class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    });
    const store = createSeedDesignStore();
    render(<ConfigurationHarness store={store} />);

    const toggle = screen.getByRole("switch", { name: "Global styles" });
    expect(toggle).toBeChecked();

    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Configure Global styles" }));
    const organization = screen.getByRole("combobox", { name: "Global style organization" });
    expect(organization).toHaveTextContent("Single file");
    fireEvent.click(organization);
    fireEvent.click(screen.getByRole("radio", { name: /Split files/ }));
    expect(store.getState().document.configuration.options.decisions["global-style-organization"]).toBe("split");

    fireEvent.click(toggle);
    expect(screen.getByRole("complementary", { name: "Global styles settings" })).toHaveTextContent("Disabled");
    expect(screen.queryByRole("combobox", { name: "Global style organization" })).toBeNull();
  });
});
