/*
 * @scenario-id web-atomic-state-decision-preview
 * @targets application:web
 * @scenario compares direct state access and identifies only the requirement it removes
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect compares direct state access and identifies only the requirement it removes
 */

import { expect, test, type Page } from "@playwright/test";
import { setSwitchState } from "./helpers.js";

async function openPolicy(page: Page, decisionId: string) {
  const decision = page.locator(`[data-decision-id="${decisionId}"]`);
  await decision.getByRole("button", { name: /^Policy effects for / }).click();
  return page.getByRole("region", { name: /^Policy effects for / });
}

test("compares direct state access and identifies only the requirement it removes", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "State", exact: true }).click();
  await setSwitchState(page, "Feature UI state", true);
  const engine = configuration.getByRole("combobox", { name: "Shared UI state implementation", exact: true });
  if (!(await engine.textContent())?.includes("Zustand")) {
    await engine.click();
    await page.getByRole("radiogroup", { name: "Shared UI state implementation", exact: true }).getByRole("radio", { name: /Zustand/ }).click();
  }
  const policy = await openPolicy(page, "ui-state-access");
  await expect(policy.locator(`[data-testid='configuration-policy-current-choice']`)).toContainText("Through actions");
  const access = configuration.getByRole("combobox", { name: "UI state writes", exact: true });
  await access.click();
  await page.getByRole("radiogroup", { name: "UI state writes", exact: true }).getByRole("radio", { name: "Direct API", exact: true }).click();
  await expect(access).toContainText("Direct API");
  const checks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  const removed = checks.locator(`[data-testid='configuration-policy-check'][data-rule-id="STATE-009"]`);
  await expect(removed).toHaveCount(1);
  await expect(removed).toContainText("No longer required for this choice");
  await expect(removed).toHaveAttribute("data-state", "inactive");
  for (const rule of ["STATE-006", "STATE-007", "STATE-008", "STATE-010"]) {
    await expect(checks.locator(`[data-testid='configuration-policy-check'][data-rule-id="${rule}"]`)).toHaveCount(0);
  }
  await expect(checks).not.toContainText("configuration not written");
  await page.screenshot({ path: testInfo.outputPath("state-access-direct-preview.png"), animations: "disabled" });

  await configuration.getByRole("button", { name: "Close policy effects", exact: true }).click();
  await expect(engine).toContainText("Zustand");
});

test("compares components-only and identifies the new presentation-hook requirement", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  const decision = configuration.locator(`[data-decision-id="ui-local-state"]`);
  const control = decision.getByRole("combobox", { name: "React local state policy", exact: true });
  if (!(await control.textContent())?.includes("Components + presentation hooks")) {
    await control.click();
    await page.getByRole("radiogroup", { name: "React local state policy", exact: true }).getByRole("radio", { name: "Components + presentation hooks", exact: true }).click();
  }
  const policy = await openPolicy(page, "ui-local-state");
  await expect(policy.locator(`[data-testid='configuration-policy-current-choice']`)).toContainText("Components + presentation hooks");
  await control.click();
  await page.getByRole("radiogroup", { name: "React local state policy", exact: true }).getByRole("radio", { name: "Components only", exact: true }).click();
  await expect(control).toContainText("Components only");
  const checks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  const added = checks.locator(`[data-testid='configuration-policy-check'][data-rule-id="STATE-012"]`);
  await expect(added).toHaveCount(1);
  await expect(added).toContainText("New requirement for this choice");
  await expect(added).toBeVisible();
  await expect(added).toHaveAttribute("data-state", "active");
  await expect(checks.locator(`[data-testid='configuration-policy-check'][data-rule-id="STATE-011"]`)).toHaveCount(0);
  await expect(policy.locator(`[data-testid='configuration-policy-current-choice']`)).toContainText("Components only");
  await page.screenshot({ path: testInfo.outputPath("local-state-components-current.png"), animations: "disabled" });
  await configuration.getByRole("button", { name: "Close policy effects", exact: true }).click();
  await expect(control).toContainText("Components only");
});
