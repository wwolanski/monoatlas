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
    selectFeatureName: state.actions.setActiveFeatureName,
    addFeature: state.actions.addFeature,
    removeFeature: state.actions.removeFeature,
    options: state.document.configuration.options,
    reference: state.projection.project.references.find((reference) => reference.nodes.some((node) => node.owner === state.document.activeFeatureName && node.role === "feature")) ?? state.projection.project.references[0],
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
    updateDecision: state.actions.updateDecision,
    updateExtension: state.actions.updateExtension,
    updatePreset: state.actions.updatePreset,
    applySeedPreset: state.actions.applySeedPreset,
    valid: true,
    reset: state.actions.reset,
  };
  return <Theme><Configuration {...props} /></Theme>;
}

describe("ports and adapters configuration", () => {
  it("toggles ports for the selected feature and updates its exported tree", () => {
    vi.stubGlobal("ResizeObserver", class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    });
    const store = createSeedDesignStore();
    store.getState().actions.addFeature("billing");
    render(<ConfigurationHarness store={store} />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Application" }), { button: 0 });

    const activeFeature = screen.getByRole("combobox", { name: "Active feature" });
    const ports = screen.getByRole("switch", { name: "Ports and adapters" });
    expect(ports).not.toBeChecked();
    fireEvent.change(activeFeature, { target: { value: "orders" } });
    fireEvent.click(ports);
    fireEvent.click(screen.getByRole("button", { name: "Configure Ports and adapters" }));

    const layout = screen.getByRole("combobox", { name: "Ports and adapters layout" });
    expect(layout).toHaveTextContent("Flat");
    fireEvent.click(layout);
    fireEvent.click(screen.getByRole("radio", { name: /Inbound and outbound/ }));

    expect(store.getState().document.configuration.featureConfigurations.orders.extensions).toEqual({ "ports-and-adapters": true });
    expect(store.getState().document.configuration.featureConfigurations.orders.decisions["ports-and-adapters-layout"]).toBe("directional");
    expect(store.getState().document.configuration.featureConfigurations.billing?.extensions).toBeUndefined();
    expect(store.getState().projection.design.architecture.features.orders.extensions).toMatchObject({ "ports-and-adapters": true });
    expect(store.getState().projection.project.references.find((reference) => reference.nodes.some((node) => node.nodeId === "feature.ports-dir" && node.owner === "orders"))).toBeDefined();
    expect(store.getState().projection.project.references.find((reference) => reference.nodes.some((node) => node.nodeId === "feature.ports-in-dir" && node.owner === "orders"))).toBeDefined();
    expect(store.getState().projection.project.references.find((reference) => reference.nodes.some((node) => node.owner === "billing" && node.role === "feature"))?.nodes.some((node) => node.nodeId === "feature.ports-dir")).toBe(false);

    fireEvent.change(activeFeature, { target: { value: "billing" } });
    expect(screen.getByRole("switch", { name: "Ports and adapters" })).not.toBeChecked();
  });
});
