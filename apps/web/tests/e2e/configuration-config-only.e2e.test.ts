/*
 * @scenario-id web-configuration-config-only
 * @targets application:web
 * @scenario applies a configuration-only choice without a requirement change
 * @flow Desktop browser interaction → rendered MonoAtlas workspace → observed result.
 * @expect applies a configuration-only choice without a requirement change
 */

import { expect, test } from "@playwright/test";

test("applies a configuration-only choice without a requirement change", async ({ page }, testInfo) => {
  await page.goto("/structure");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "Application", exact: true }).click();
  await configuration.getByRole("button", { name: "Configure Application", exact: true }).click();
  const control = configuration.getByRole("combobox", { name: "Use-case organization", exact: true });
  await expect(control).toContainText("Use cases together");
  const trigger = configuration.getByRole("button", { name: "Policy effects for Use-case organization", exact: true });
  await trigger.click();
  const policy = configuration.getByRole("region", { name: "Policy effects for Use-case organization", exact: true });
  await expect(policy.getByRole("heading", { name: "Use-case organization", exact: true })).toBeFocused();
  await expect(policy).toContainText("No policy effects are declared for this decision.");
  await expect(policy.locator(`[data-testid='configuration-policy-current-choice']`)).toContainText("Use cases together");
  await expect(configuration.getByRole("tablist", { name: "Configuration categories", exact: true })).toBeVisible();
  await policy.getByRole("tab", { name: /^Linked checks/ }).click();
  await expect(policy).toContainText("No linked checks are declared for this decision.");

  await control.click();
  await page.getByRole("radiogroup", { name: "Use-case organization", exact: true }).getByRole("radio", { name: "Read / write", exact: true }).click();
  await expect(control).toContainText("Read / write");
  await expect(policy.locator(`[data-testid='configuration-policy-current-choice']`)).toContainText("Read / write");
  await expect(policy.getByRole("tabpanel", { name: /^Linked checks/ })).toContainText("No linked checks are declared for this decision.");
  await expect(policy).toContainText("Configuration changed without changing requirements.");
  await expect(policy.getByRole("tab", { name: /^Linked checks/ })).toHaveAttribute("aria-selected", "true");
  await page.screenshot({ path: testInfo.outputPath("config-only-choice-current.png"), animations: "disabled" });

  await configuration.getByRole("button", { name: "Close policy effects", exact: true }).click();
  await expect(trigger).toBeFocused();
  await expect(control).toContainText("Read / write");
});
