import { Theme } from "@radix-ui/themes";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { createSeedDesignStore } from "@explorer/features/seed-design/application/state/store/seed-design-store.js";
import { createWorkspaceDraft } from "@explorer/features/seed-design/application/use-cases/workspace-draft.js";
import { SeedDesignFeature } from "@explorer/features/seed-design/composition/seed-design-feature.js";

describe("configuration-only decision navigation", () => {
  it("edits through the configuration picker and returns from policy effects to an editable configuration", async () => {
    const user = userEvent.setup();
    localStorage.setItem("monoatlas.explorer.structure.draft.v1", JSON.stringify(createWorkspaceDraft(createSeedDesignStore().getState(), "configuration-test")));
    render(<Theme><SeedDesignFeature>{({ sidebar }) => sidebar}</SeedDesignFeature></Theme>);
    await user.click(screen.getByRole("button", { name: /^Application$/ }));
    await user.click(screen.getByRole("button", { name: "Configure Application" }));

    const picker = screen.getByRole("combobox", { name: "Use-case organization" });
    await user.click(picker);
    await user.click(screen.getByRole("radio", { name: /^Read \/ write$/ }));
    expect(screen.getByRole("combobox", { name: "Use-case organization" })).toHaveTextContent("Read / write");

    const trigger = screen.getByRole("button", { name: "Policy effects for Use-case organization" });
    await user.click(trigger);
    const page = screen.getByRole("region", { name: "Policy effects for Use-case organization" });
    expect(within(page).getByRole("heading", { name: "Use-case organization" })).toHaveFocus();
    expect(within(page).getByText(/No policy effects are declared/)).toBeVisible();
    await user.click(within(page).getByRole("tab", { name: /^Linked checks/ }));
    expect(within(page).getByText("No linked checks are declared for this decision.")).toBeVisible();
    expect(within(page).getByText("Configuration changed without changing requirements.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Back to previous settings" }));
    expect(trigger).toHaveFocus();
    expect(screen.getByRole("combobox", { name: "Use-case organization" })).toHaveTextContent("Read / write");
    expect(screen.getByRole("combobox", { name: "Use-case organization" })).toBeEnabled();
  });
});
