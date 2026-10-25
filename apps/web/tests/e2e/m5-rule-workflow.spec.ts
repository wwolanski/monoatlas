import { expect, test, type Locator, type Page } from "@playwright/test";

async function choose(page: Page, configuration: Locator, label: string, option: string): Promise<void> {
  await configuration.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("radiogroup", { name: label, exact: true }).getByRole("radio", { name: option, exact: true }).click();
}

test("keeps selector requirements and inspector navigation with their feature across engines", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("textbox", { name: "New feature name", exact: true }).fill("billing");
  await configuration.getByRole("button", { name: "Add feature", exact: true }).click();
  await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("orders");
  await configuration.getByRole("tab", { name: "State", exact: true }).click();
  await choose(page, configuration, "Shared UI state implementation", "Zustand v5");
  await choose(page, configuration, "UI state selectors", "Selectors directory");
  const trigger = configuration.getByRole("button", { name: "Policy effects for UI state selectors", exact: true });
  await trigger.click();
  const policy = configuration.getByRole("region", { name: "Policy effects for UI state selectors", exact: true });
  await policy.getByRole("tab", { name: /^Linked checks/ }).click();
  const checks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  await expect(checks).toContainText("feature: orders");
  await expect(checks).not.toContainText("billing");
  for (const id of ["BOUNDARY-031", "PURITY-001", "PURITY-002", "STATE-010"]) {
    await expect(checks.getByRole("button", { name: new RegExp(`^Read ${id}:`) })).toBeVisible();
  }
  await page.screenshot({ path: testInfo.outputPath("m5-orders-zustand-directory.png"), animations: "disabled" });
  await configuration.getByRole("button", { name: "Back to configuration", exact: true }).click();
  await expect(trigger).toBeFocused();

  await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("billing");
  await choose(page, configuration, "Shared UI state implementation", "React reducer + context");
  await choose(page, configuration, "UI state selectors", "Beside state");
  await trigger.click();
  await expect(policy).toContainText("Feature: billing");
  await policy.getByRole("tab", { name: /^Linked checks/ }).click();
  await expect(checks).not.toContainText("passed");
  await expect(checks).not.toContainText("orders");
  await page.screenshot({ path: testInfo.outputPath("m5-billing-react-colocated.png"), animations: "disabled" });
  await configuration.getByRole("button", { name: "Back to configuration", exact: true }).click();

  // Inspecting another feature must take configuration back to that feature.
  const path = "client/src/features/orders/ui/hooks/ui-state";
  await page.getByRole("textbox", { name: "Search structure", exact: true }).fill(path);
  await page.getByRole("button", { name: `Inspect ${path}`, exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector", exact: true });
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  await inspector.getByRole("button", { name: "Why STATE-010 applies", exact: true }).click();
  await expect(inspector.locator(".rule-inspector-content")).toContainText("orders");
  await inspector.getByRole("button", { name: "Configure UI state selectors", exact: true }).click();
  await expect(configuration.getByRole("combobox", { name: "Active feature", exact: true })).toHaveValue("orders");
  await expect(configuration.getByRole("combobox", { name: "UI state selectors", exact: true })).toBeFocused();
  await expect(configuration.getByRole("combobox", { name: "UI state selectors", exact: true })).toContainText("Selectors directory");
  await expect(configuration.getByRole("combobox", { name: "Shared UI state implementation", exact: true })).toContainText("Zustand");
  await page.screenshot({ path: testInfo.outputPath("m5-inspector-owner-return.png"), animations: "disabled" });
});

test("previews a global engine change with all owners and accompanying choices, then recalculates after editing", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("textbox", { name: "New feature name", exact: true }).fill("billing");
  await configuration.getByRole("button", { name: "Add feature", exact: true }).click();
  await configuration.getByRole("tab", { name: "State", exact: true }).click();
  const global = configuration.getByRole("group", { name: "Global state", exact: true });
  await global.getByRole("switch", { name: "Global state", exact: true }).click();
  await choose(page, global, "Global state implementation", "Zustand v5");
  await choose(page, global, "Global state binding", "Direct consumption");
  await choose(page, global, "Global state writes", "Direct API");
  await choose(page, global, "Zustand subscription strategy", "Atomic reads");
  const trigger = global.getByRole("button", { name: "Policy effects for Global state implementation", exact: true });
  await trigger.click();
  const policy = configuration.getByRole("region", { name: "Policy effects for Global state implementation", exact: true });
  await policy.getByRole("tab", { name: "Preview change", exact: true }).click();
  const preview = policy.getByRole("region", { name: "Decision change preview", exact: true });
  await preview.getByRole("combobox", { name: "Proposed choice", exact: true }).selectOption("react");
  await expect(preview.getByRole("status")).toContainText("Proposal ready · requirements changed");
  await expect(preview).toContainText("Compared owners: billing, orders, repository");
  const diff = preview.getByRole("region", { name: "Configuration diff", exact: true });
  for (const id of ["engine", "binding", "access", "subscriptions"]) {
    await expect(diff.getByText(`architecture.decisions.global-state-${id}`, { exact: true })).toBeVisible();
  }
  await expect(diff.getByText(/Required consequence/)).toHaveCount(3);
  await page.screenshot({ path: testInfo.outputPath("m5-global-dependent-preview.png"), animations: "disabled" });
  await configuration.getByRole("button", { name: "Back to configuration", exact: true }).click();
  await expect(global.getByRole("combobox", { name: "Global state implementation", exact: true })).toContainText("Zustand");
  await choose(page, global, "Global state implementation", "React reducer + context");
  await trigger.click();
  await policy.getByRole("tab", { name: "Preview change", exact: true }).click();
  await preview.getByRole("combobox", { name: "Proposed choice", exact: true }).selectOption("react");
  // The editor restores the inherited default. Proposing the same value
  // explicitly changes its origin, while keeping every requirement intact.
  await expect(preview.getByRole("status")).toContainText("Proposal ready · origins only");
  await expect(preview.getByRole("region", { name: "Enable requirements", exact: true })).toContainText("0 applications");
  await expect(preview.getByRole("region", { name: "Disable requirements", exact: true })).toContainText("0 applications");
  await expect(preview.getByRole("region", { name: "Changed requirements", exact: true })).toContainText("0 applications");
  await expect(diff).toContainText("architecture.decisions.global-state-engine");
  await expect(diff).not.toContainText("architecture.decisions.global-state-binding");
});
