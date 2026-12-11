/*
 * @scenario-id web-m5-rule-workflow
 * @targets application:web
 * @scenario keeps selector requirements and inspector navigation with their feature across engines
 * @flow Desktop browser interaction → rendered MonoAtlas workspace → observed result.
 * @expect keeps selector requirements and inspector navigation with their feature across engines
 */

import { expect, test, type Locator, type Page } from "@playwright/test";
import { setSwitchState } from "./helpers.js";

async function openSettings(configuration: Locator, category: string, module: string): Promise<Locator> {
  const categoryTab = configuration.getByRole("tab", { name: category, exact: true });
  if (await categoryTab.getAttribute("aria-selected") !== "true") await categoryTab.click();
  const settings = configuration.getByRole("complementary", { name: `${module} settings`, exact: true });
  if (!await settings.count()) await configuration.getByRole("button", { name: `Configure ${module}`, exact: true }).click();
  return settings;
}

async function choose(page: Page, configuration: Locator, label: string, option: string): Promise<void> {
  const control = configuration.getByRole("combobox", { name: label, exact: true });
  if ((await control.textContent())?.trim() === option) return;
  await control.click();
  await page.getByRole("radiogroup", { name: label, exact: true }).getByRole("radio", { name: option, exact: true }).click();
}

test("keeps selector requirements and inspector navigation with their feature across engines", async ({ page }, testInfo) => {
  await page.goto("/structure");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("textbox", { name: "New feature name", exact: true }).fill("billing");
  await configuration.getByRole("button", { name: "Add feature", exact: true }).click();
  await configuration.getByRole("tab", { name: "Application", exact: true }).click();
  await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("orders");
  await configuration.getByRole("tab", { name: "State", exact: true }).click();
  await setSwitchState(page, "Feature UI state", true);
  const settings = await openSettings(configuration, "State", "Feature UI state");
  await choose(page, settings, "Shared UI state implementation", "Zustand v5");
  await choose(page, settings, "UI state selectors", "Selectors directory");
  const trigger = settings.getByRole("button", { name: "Policy effects for UI state selectors", exact: true });
  await trigger.click();
  const policy = settings.getByRole("region", { name: "Policy effects for UI state selectors", exact: true });
  await expect(policy).toContainText("Feature: orders");
  await policy.getByRole("tab", { name: /^Linked checks/ }).click();
  const checks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  await expect(checks).not.toContainText("billing");
  for (const id of ["BOUNDARY-031", "PURITY-001", "PURITY-002", "STATE-010"]) {
    await expect(checks.getByRole("button", { name: new RegExp(`^Read ${id}:`) })).toBeVisible();
  }
  await page.screenshot({ path: testInfo.outputPath("m5-orders-zustand-directory.png"), animations: "disabled" });
  await settings.getByRole("button", { name: "Close policy effects", exact: true }).click();
  await expect(trigger).toBeFocused();

  await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("billing");
  await setSwitchState(page, "Feature UI state", true);
  await choose(page, settings, "Shared UI state implementation", "React reducer + context");
  await choose(page, settings, "UI state selectors", "Beside state");
  await trigger.click();
  await expect(policy).toContainText("Feature: billing");
  await policy.getByRole("tab", { name: /^Linked checks/ }).click();
  await expect(checks).not.toContainText("passed");
  await expect(policy).not.toContainText("orders");
  await page.screenshot({ path: testInfo.outputPath("m5-billing-react-colocated.png"), animations: "disabled" });
  await settings.getByRole("button", { name: "Close policy effects", exact: true }).click();

  // Inspecting another feature must take configuration back to that feature.
  const path = "client/src/features/orders/ui/hooks/ui-state";
  await page.getByRole("textbox", { name: "Search structure", exact: true }).fill(path);
  await page.getByRole("button", { name: `Inspect ${path}`, exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector", exact: true });
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  await inspector.getByRole("button", { name: "Why STATE-010 applies", exact: true }).click();
  await expect(inspector.locator(`[data-testid='rule-inspector-content']`)).toContainText("orders");
  await inspector.getByRole("button", { name: "Configure UI state selectors", exact: true }).click();
  const focusedSettings = configuration.getByRole("complementary", { name: "Feature UI state settings", exact: true });
  await expect(configuration.getByRole("combobox", { name: "Active feature", exact: true })).toHaveValue("orders");
  await expect(focusedSettings.getByRole("combobox", { name: "UI state selectors", exact: true })).toBeFocused();
  await expect(focusedSettings.getByRole("combobox", { name: "UI state selectors", exact: true })).toContainText("Selectors directory");
  await expect(focusedSettings.getByRole("combobox", { name: "Shared UI state implementation", exact: true })).toContainText("Zustand");
  await page.screenshot({ path: testInfo.outputPath("m5-inspector-owner-return.png"), animations: "disabled" });
});

test("compares a global engine change with every owner and related checks", async ({ page }, testInfo) => {
  await page.goto("/structure");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("textbox", { name: "New feature name", exact: true }).fill("billing");
  await configuration.getByRole("button", { name: "Add feature", exact: true }).click();
  await configuration.getByRole("tab", { name: "State", exact: true }).click();
  await setSwitchState(page, "Feature UI state", true);
  const global = configuration.getByRole("region", { name: "Global state", exact: true });
  await global.getByRole("switch", { name: "Global state", exact: true }).click();
  const globalSettings = await openSettings(configuration, "State", "Global state");
  await choose(page, globalSettings, "Global state implementation", "Zustand v5");
  await choose(page, globalSettings, "Global state binding", "Direct consumption");
  await choose(page, globalSettings, "Global state writes", "Direct API");
  await choose(page, globalSettings, "Zustand subscription strategy", "Atomic reads");
  const trigger = globalSettings.getByRole("button", { name: "Policy effects for Global state implementation", exact: true });
  await trigger.click();
  const policy = globalSettings.getByRole("region", { name: "Policy effects for Global state implementation", exact: true });
  await expect(policy.locator(`[data-testid='configuration-policy-current-choice']`)).toContainText("Zustand v5");
  await choose(page, globalSettings, "Global state implementation", "React reducer + context");
  await expect(policy.locator(`[data-testid='configuration-policy-current-choice']`)).toContainText("React reducer + context");
  await expect(policy).toContainText("Whole repository");
  const checks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  await expect(policy.getByRole("tab", { name: /^Linked checks/ })).toHaveAttribute("aria-selected", "true");
  await expect(checks).toBeVisible();
  await expect(checks).not.toContainText("Not run");
  const impact = checks.locator(`[data-testid='configuration-choice-impact']`);
  await impact.getByText(/^Also changed/).click();
  const related = impact.getByRole("region", { name: "Related choices", exact: true });
  await expect(related).toContainText("Global state binding");
  await expect(related).toContainText("Global state writes");
  await expect(related).toContainText("Direct consumption");
  await expect(related).toContainText("Atomic reads");
  await expect(impact.getByRole("region", { name: "Structure changes", exact: true })).toBeVisible();
  await expect(impact.getByRole("region", { name: "Package changes", exact: true })).toBeVisible();
  await expect(impact).not.toContainText("architecture.decisions");
  await expect(impact).not.toContainText("package.json");
  await page.screenshot({ path: testInfo.outputPath("m5-global-current-checks.png"), animations: "disabled" });
});
