import { expect, test } from "@playwright/test";

const atomicRules = ["BOUNDARY-031", "PURITY-001", "PURITY-002", "STATE-010"];

test("previews the atomic selector choice without writing configuration, then reflects an editor change", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "State", exact: true }).click();
  const engine = configuration.getByRole("combobox", { name: "Shared UI state implementation", exact: true });
  if (!(await engine.textContent())?.includes("Zustand")) {
    await engine.click();
    await page.getByRole("radiogroup", { name: "Shared UI state implementation", exact: true }).getByRole("radio", { name: /Zustand/ }).click();
  }
  const decision = configuration.locator('[data-decision-id="ui-state-selectors"]');
  const control = decision.getByRole("combobox", { name: "UI state selectors", exact: true });
  await control.click();
  await page.getByRole("radiogroup", { name: "UI state selectors", exact: true }).getByRole("radio", { name: "Beside state", exact: true }).click();
  await expect(control).toContainText("Beside state");

  await decision.getByRole("button", { name: "Policy effects for UI state selectors", exact: true }).click();
  const policy = configuration.getByRole("region", { name: "Policy effects for UI state selectors", exact: true });
  await expect(policy.locator('.configuration-policy-option[aria-current="true"]')).toContainText("Beside state");
  await policy.getByRole("radio", { name: "Selectors directory", exact: true }).check();
  await expect(policy.getByRole("status")).toContainText("Preview");
  await expect(policy.getByRole("status")).toContainText("Configuration unchanged");
  await expect(policy.locator('.configuration-policy-option[data-selected="true"]')).toContainText("Selectors directory");
  const checksTab = policy.getByRole("tab", { name: /^Linked checks/ });
  await expect(checksTab).toHaveAttribute("aria-selected", "true");
  const checks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  for (const rule of atomicRules) {
    const row = checks.locator(`.configuration-policy-check[data-rule-id="${rule}"]`);
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute("data-state", "active");
    await expect(row).toContainText("New requirement for this choice");
    await expect(row.getByText("What this check covers", { exact: true })).toBeVisible();
  }
  await expect(checks).not.toContainText("billing");
  await expect(checks).not.toContainText("Not run");
  await page.screenshot({ path: testInfo.outputPath("atomic-selector-preview.png"), animations: "disabled" });

  await policy.getByRole("button", { name: "Back to current", exact: true }).click();
  await expect(policy.getByRole("radio", { name: "Beside state", exact: true })).toBeChecked();
  await expect(policy.getByRole("status")).toHaveCount(0);
  await configuration.getByRole("button", { name: "Back to configuration", exact: true }).click();
  await expect(control).toContainText("Beside state");

  await control.click();
  await page.getByRole("radiogroup", { name: "UI state selectors", exact: true }).getByRole("radio", { name: "Selectors directory", exact: true }).click();
  await expect(control).toContainText("Selectors directory");
  await decision.getByRole("button", { name: "Policy effects for UI state selectors", exact: true }).click();
  await policy.getByRole("tab", { name: /^Linked checks/ }).click();
  const currentChecks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  for (const rule of atomicRules) {
    const row = currentChecks.locator(`.configuration-policy-check[data-rule-id="${rule}"]`);
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute("data-state", "active");
    await expect(row).not.toContainText("billing");
  }
  await page.screenshot({ path: testInfo.outputPath("atomic-selector-linked-checks.png"), animations: "disabled" });

  await policy.getByRole("radio", { name: "Beside state", exact: true }).check();
  await expect(policy.getByRole("status")).toContainText("Configuration unchanged");
  await expect(policy).toContainText("Back to current");
  for (const rule of atomicRules) {
    const row = policy.getByRole("tabpanel", { name: /^Linked checks/ }).locator(`.configuration-policy-check[data-rule-id="${rule}"]`);
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute("data-state", "inactive");
    await expect(row).toContainText("No longer required for this choice");
  }
  await page.screenshot({ path: testInfo.outputPath("atomic-selector-colocated-preview.png"), animations: "disabled" });
  await policy.getByRole("button", { name: "Back to current", exact: true }).click();
  await expect(policy.getByRole("radio", { name: "Selectors directory", exact: true })).toBeChecked();
  await configuration.getByRole("button", { name: "Back to configuration", exact: true }).click();
  await expect(control).toContainText("Selectors directory");
});
