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
  await expect(policy).toContainText("Feature: orders");
  await policy.getByRole("tab", { name: /^Linked checks/ }).click();
  const checks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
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
  await expect(policy).not.toContainText("orders");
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

test("previews a global engine change with every owner and related architecture changes, then recalculates after editing", async ({ page }, testInfo) => {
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
  await expect(policy.locator('.configuration-policy-option[aria-current="true"]')).toContainText("Zustand v5");
  await policy.getByRole("radio", { name: "React reducer + context", exact: true }).check();
  await expect(policy.getByRole("status")).toContainText("Preview");
  await expect(policy.getByRole("status")).toContainText("Configuration unchanged");
  await expect(policy.locator('.configuration-policy-option[data-selected="true"]')).toContainText("React reducer + context");
  await expect(policy).toContainText("Whole repository");
  const checks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  const impact = checks.locator(".configuration-choice-impact");
  await impact.getByText(/^Also changes/).click();
  const related = impact.getByRole("region", { name: "Related choices", exact: true });
  await expect(related).toBeVisible();
  await expect(related).toContainText("Global state binding");
  await expect(related).toContainText("Global state writes");
  await expect(related).toContainText("Direct consumption");
  await expect(related).toContainText("Atomic reads");
  const structure = impact.getByRole("region", { name: "Structure changes", exact: true });
  await expect(structure).toBeVisible();
  const packages = impact.getByRole("region", { name: "Package changes", exact: true });
  await expect(packages).toBeVisible();
  await expect(impact).not.toContainText("architecture.decisions");
  await expect(impact).not.toContainText("package.json");
  await related.evaluate((element) => element.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: testInfo.outputPath("m5-global-dependent-preview.png"), animations: "disabled" });
  await policy.getByRole("button", { name: "Back to current", exact: true }).click();
  await expect(policy.locator('.configuration-policy-option[aria-current="true"]')).toContainText("Zustand v5");
  await configuration.getByRole("button", { name: "Back to configuration", exact: true }).click();
  await expect(global.getByRole("combobox", { name: "Global state implementation", exact: true })).toContainText("Zustand");
  await choose(page, global, "Global state implementation", "React reducer + context");
  await trigger.click();
  await policy.getByRole("radio", { name: "Zustand v5", exact: true }).check();
  await expect(policy.getByRole("status")).toContainText("Configuration unchanged");
  await expect(policy.locator('.configuration-policy-option[data-selected="true"]')).toContainText("Zustand v5");
  await expect(policy.locator('.configuration-policy-option[aria-current="true"]')).toContainText("React reducer + context");
  await expect(policy).toContainText("Whole repository");
  await page.screenshot({ path: testInfo.outputPath("m5-global-recalculated-preview.png"), animations: "disabled" });
});
