import { Theme } from "@radix-ui/themes";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { SeedDesignFeature } from "@web/features/seed-design/composition/seed-design-feature.js";

describe("configuration-only decision navigation", () => {
  it("edits through the configuration picker and returns from policy effects to an editable configuration", async () => {
    const user = userEvent.setup();
    render(<Theme><SeedDesignFeature>{({ sidebar }) => sidebar}</SeedDesignFeature></Theme>);
    await user.click(screen.getByRole("tab", { name: "Application", exact: true }));

    const picker = screen.getByRole("combobox", { name: "Use-case organization" });
    await user.click(picker);
    await user.click(screen.getByRole("radio", { name: "Read / write", exact: true }));
    expect(screen.getByRole("combobox", { name: "Use-case organization" })).toHaveTextContent("Read / write");

    const trigger = screen.getByRole("button", { name: "Policy effects for Use-case organization" });
    await user.click(trigger);
    const page = screen.getByRole("region", { name: "Policy effects for Use-case organization" });
    expect(within(page).getByRole("heading", { name: "Use-case organization" })).toHaveFocus();
    expect(within(page).getByText(/No policy effects are declared/)).toBeVisible();
    await user.click(within(page).getByRole("tab", { name: /^Linked checks/ }));
    expect(within(page).getByText("No linked checks are declared for this decision.")).toBeVisible();
    expect(within(page).getByText("Configuration changed without changing requirements.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Close policy effects" }));
    expect(trigger).toHaveFocus();
    expect(screen.getByRole("combobox", { name: "Use-case organization" })).toHaveTextContent("Read / write");
    expect(screen.getByRole("combobox", { name: "Use-case organization" })).toBeEnabled();
  });
});
