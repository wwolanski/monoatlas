import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import { createSeedDocument } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import { ConfigurationSeedPresetPicker } from "@web/features/seed-design/ui/components/configuration/configuration-seed-preset-picker.js";

function createStarterSeedDesignStore() {
  const document = createSeedDocument();
  return createSeedDesignStore({ ...document, selection: { ...document.selection, starters: true } });
}

describe("repository seed preset picker", () => {
  it("applies an expanded recipe as editable feature choices while preserving application setup", () => {
    const store = createStarterSeedDesignStore();
    const actions = store.getState().actions;
    actions.updateDecision("ui-hooks", "directory");
    actions.setApplicationIdentity("admin");
    actions.setApplicationRoot("portal");
    actions.setRootEnabled("packages", true);
    actions.setClientTestingEnabled(false);

    render(<ConfigurationSeedPresetPicker applySeedPreset={actions.applySeedPreset} />);
    expect(screen.getByText(/replaces the selected application’s feature choices/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "React application recipe" }), { target: { value: "warehouse-management@1" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply application recipe" }));

    const applied = store.getState();
    expect(applied.document.featureNames).toEqual(["inventory"]);
    expect(applied.document.activeFeatureName).toBe("inventory");
    expect(Object.keys(applied.document.configuration.featureConfigurations.inventory.decisions).length).toBeGreaterThan(1);
    expect(applied.document.selection.examples.length).toBeGreaterThan(1);
    expect(applied.document.selection.examples.every((example) => example.owner === "inventory")).toBe(true);
    expect(applied.document.selection.excluded).toEqual([]);
    expect(applied.document.applications.admin).toMatchObject({ root: "portal", testing: null });
    expect(applied.document.paths.packages).toBe("packages");
    expect(applied.projection.design.paths).toMatchObject({ source: "portal/src", tests: "portal/tests", packages: "packages" });
    expect(applied.projection.error).toBeNull();
    expect(applied.document.selectionNotice).toContain("expanded architecture choices and examples are editable");

    applied.actions.updateDecision("ui-state-engine", "react");
    const edited = store.getState();
    expect(edited.projection.error).toBeNull();
    expect(edited.document.configuration.featureConfigurations.inventory.decisions["ui-state-engine"]).toBe("react");
    expect(edited.projection.design.architecture.features.inventory.decisions["ui-state-engine"]).toBe("react");
  });
});
