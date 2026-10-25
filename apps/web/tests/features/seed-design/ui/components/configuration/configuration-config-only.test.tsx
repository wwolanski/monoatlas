import { Theme } from "@radix-ui/themes";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { SeedDesignFeature } from "@web/features/seed-design/composition/seed-design-feature.js";

describe("configuration-only decision navigation", () => {
  it("opens a decision without policy effects, previews its diff and restores focus without editing", async () => {
    const user = userEvent.setup();
    render(<Theme><SeedDesignFeature>{({ sidebar }) => sidebar}</SeedDesignFeature></Theme>);
    await user.click(screen.getByRole("tab", { name: "Application", exact: true }));
    const trigger = screen.getByRole("button", { name: "Policy effects for Use-case organization" });
    await user.click(trigger);
    const page = screen.getByRole("region", { name: "Policy effects for Use-case organization" });
    expect(within(page).getByRole("heading", { name: "Use-case organization" })).toHaveFocus();
    expect(within(page).getByText(/No policy effects are declared/)).toBeVisible();
    expect(page.querySelector('[aria-current="true"]')).toHaveTextContent("Use cases together");
    await user.click(within(page).getByRole("tab", { name: /^Linked checks/ }));
    expect(within(page).getByText("No linked checks are declared for this decision.")).toBeVisible();
    await user.click(within(page).getByRole("tab", { name: /^Preview change/ }));
    fireEvent.change(within(page).getByRole("combobox", { name: "Proposed choice" }), { target: { value: "read-write" } });
    expect(within(page).getByRole("status")).toHaveTextContent("Proposal ready · config only");
    const diff = within(page).getByRole("region", { name: "Configuration diff" });
    expect(diff).toHaveTextContent("architecture.features.orders.decisions.use-case-organization");
    expect(diff).toHaveTextContent('"read-write"');
    expect(within(page).getByRole("region", { name: "Enable requirements" })).toHaveTextContent("0 applications");
    await user.click(screen.getByRole("button", { name: "Back to configuration" }));
    expect(trigger).toHaveFocus();
    expect(screen.getByRole("combobox", { name: "Use-case organization" })).toHaveTextContent("Use cases together");
  });
});
