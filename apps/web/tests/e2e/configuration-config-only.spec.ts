import { expect, test } from "@playwright/test";

test("previews a configuration-only choice without a requirement change", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "Application", exact: true }).click();
  const control = configuration.getByRole("combobox", { name: "Use-case organization", exact: true });
  await expect(control).toContainText("Use cases together");
  const trigger = configuration.getByRole("button", { name: "Policy effects for Use-case organization", exact: true });
  await trigger.click();
  const policy = configuration.getByRole("region", { name: "Policy effects for Use-case organization", exact: true });
  await expect(policy.getByRole("heading", { name: "Use-case organization", exact: true })).toBeFocused();
  await expect(policy).toContainText("No policy effects are declared for this decision.");
  await expect(policy.locator('.configuration-policy-option[aria-current="true"]')).toContainText("Use cases together");
  await expect(policy.locator('.configuration-policy-option[data-selected="true"]')).toContainText("Use cases together");
  await policy.getByRole("tab", { name: /^Linked checks/ }).click();
  await expect(policy).toContainText("No linked checks are declared for this decision.");

  await policy.getByRole("radio", { name: "Read / write", exact: true }).check();
  await expect(policy.getByRole("status")).toContainText("Preview");
  await expect(policy.getByRole("status")).toContainText("Configuration unchanged");
  await expect(policy.getByRole("status")).toContainText("without changing requirements");
  await expect(policy).toContainText("This changes configuration without changing requirements.");
  await expect(policy.getByRole("tabpanel", { name: /^Linked checks/ })).toContainText("No linked checks are declared for this decision.");
  await page.screenshot({ path: testInfo.outputPath("config-only-choice-preview.png"), animations: "disabled" });

  await policy.getByRole("button", { name: "Back to current", exact: true }).click();
  await expect(policy.getByRole("radio", { name: "Use cases together", exact: true })).toBeChecked();
  await expect(policy.locator('.configuration-policy-option[data-selected="true"]')).toContainText("Use cases together");
  await configuration.getByRole("button", { name: "Back to configuration", exact: true }).click();
  await expect(trigger).toBeFocused();
  await expect(control).toContainText("Use cases together");
});
