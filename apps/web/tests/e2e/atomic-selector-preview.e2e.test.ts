/*
 * @scenario-id web-atomic-selector-preview
 * @targets application:web
 * @scenario compares atomic selector requirements and follows configuration changes
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect compares atomic selector requirements and follows configuration changes
 */

import { expect, test } from "@playwright/test";
import { setSwitchState } from "./helpers.js";

const atomicRules = ["BOUNDARY-031", "PURITY-001", "PURITY-002", "STATE-010"];

test("compares atomic selector requirements and follows configuration changes", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "State", exact: true }).click();
  await setSwitchState(page, "Feature UI state", true);
  const engine = configuration.getByRole("combobox", { name: "Shared UI state implementation", exact: true });
  if (!(await engine.textContent())?.includes("Zustand")) {
    await engine.click();
    await page.getByRole("radiogroup", { name: "Shared UI state implementation", exact: true }).getByRole("radio", { name: /Zustand/ }).click();
  }
  const decision = configuration.locator(`[data-decision-id="ui-state-selectors"]`);
  const control = decision.getByRole("combobox", { name: "UI state selectors", exact: true });
  await control.click();
  await page.getByRole("radiogroup", { name: "UI state selectors", exact: true }).getByRole("radio", { name: "Beside state", exact: true }).click();
  await expect(control).toContainText("Beside state");

  await decision.getByRole("button", { name: "Policy effects for UI state selectors", exact: true }).click();
  const policy = configuration.getByRole("region", { name: "Policy effects for UI state selectors", exact: true });
  await expect(policy.locator(`[data-testid='configuration-policy-current-choice']`)).toContainText("Beside state");
  await expect(decision).toHaveAttribute("data-policy-focused", "true");
  await expect(decision).not.toHaveAttribute("inert", "");
  const unrelatedEngine = configuration.locator(`[data-decision-id="ui-state-engine"]`);
  await expect(unrelatedEngine).toHaveAttribute("data-policy-muted", "true");
  await expect(unrelatedEngine).toHaveAttribute("inert", "");
  await policy.getByRole("tab", { name: /^Linked checks/ }).click();
  await expect(policy.locator(`[data-testid='configuration-check-highlight']`)).toHaveCount(0);
  for (const rule of atomicRules) {
    await expect(policy.locator(`[data-testid='configuration-policy-check'][data-rule-id="${rule}"]`).getByRole("img", { name: "Not required", exact: true })).toBeVisible();
  }
  await control.click();
  await page.getByRole("radiogroup", { name: "UI state selectors", exact: true }).getByRole("radio", { name: "Selectors directory", exact: true }).click();
  await expect(control).toContainText("Selectors directory");
  const checksTab = policy.getByRole("tab", { name: /^Linked checks/ });
  await expect(checksTab).toHaveAttribute("aria-selected", "true");
  const checks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  for (const rule of atomicRules) {
    const row = checks.locator(`[data-testid='configuration-policy-check'][data-rule-id="${rule}"]`);
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute("data-state", "active");
    await expect(row.getByRole("img", { name: "Required", exact: true })).toHaveCSS("color", "rgb(22, 163, 74)");
    const highlight = row.locator(`[data-testid='configuration-check-highlight']`);
    await expect(highlight).toHaveCount(1);
    await expect(highlight).toHaveCSS("animation-name", /change-highlight-fade/);
    await expect(highlight).toHaveCSS("animation-duration", "2s");
    await expect(highlight).toHaveCSS("border-top-color", "rgb(34, 197, 94)");
    await expect(highlight).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(row.getByText("What this check covers", { exact: true })).toBeVisible();
  }
  await expect(checks).not.toContainText("billing");
  await expect(checks).not.toContainText("Not run");
  await page.screenshot({ path: testInfo.outputPath("atomic-selector-current.png"), animations: "disabled" });
  await expect(checks.locator(`[data-testid='configuration-check-highlight']`)).toHaveCount(0);

  await control.click();
  await page.getByRole("radiogroup", { name: "UI state selectors", exact: true }).getByRole("radio", { name: "Beside state", exact: true }).click();
  await expect(control).toContainText("Beside state");
  await expect(policy.locator(`[data-testid='configuration-policy-current-choice']`)).toContainText("Beside state");
  await expect(policy.getByRole("tab", { name: /^Linked checks/ })).toHaveAttribute("aria-selected", "true");
  const checksAfterSwitch = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  for (const rule of atomicRules) {
    const row = checksAfterSwitch.locator(`[data-testid='configuration-policy-check'][data-rule-id="${rule}"]`);
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute("data-state", "inactive");
    await expect(row.getByRole("img", { name: "Not required", exact: true })).toHaveCSS("color", "rgb(220, 38, 38)");
    await expect(row.locator(`[data-testid='configuration-check-highlight']`)).toHaveCount(0);
  }
  await page.screenshot({ path: testInfo.outputPath("atomic-selector-colocated-current.png"), animations: "disabled" });
  await control.click();
  await page.getByRole("radiogroup", { name: "UI state selectors", exact: true }).getByRole("radio", { name: "Selectors directory", exact: true }).click();
  await expect(checksAfterSwitch.locator(`[data-testid='configuration-check-highlight']`)).toHaveCount(atomicRules.length);
  await configuration.getByRole("button", { name: "Close policy effects", exact: true }).click();
  await expect(control).toContainText("Selectors directory");
  await expect(decision).not.toHaveAttribute("data-policy-focused", "true");
  await expect(unrelatedEngine).not.toHaveAttribute("data-policy-muted", "true");
  await expect(unrelatedEngine).not.toHaveAttribute("inert", "");
});
