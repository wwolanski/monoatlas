import { expect, test } from "@playwright/test";

const atomicRules = ["BOUNDARY-031", "PURITY-001", "PURITY-002", "STATE-010"];

test("previews the atomic selector change, keeps the design unchanged, and then reflects an editor change", async ({ page }, testInfo) => {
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
  await page.getByRole("button", { name: "Contract changes", exact: true }).click();
  const initialHistory = page.getByRole("dialog", { name: "Contract changes", exact: true });
  const initialEdits = await initialHistory.getByRole("button", { name: /^Inspect edit \d+$/ }).count();
  await page.keyboard.press("Escape");
  await decision.getByRole("button", { name: "Policy effects for UI state selectors", exact: true }).click();
  const policy = configuration.getByRole("region", { name: "Policy effects for UI state selectors", exact: true });
  await policy.getByRole("tab", { name: /^Linked checks/ }).click();
  const checks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  await expect(policy.getByRole("tab", { name: /^Linked checks/ })).toContainText("0");
  await expect(checks.getByRole("region", { name: "Applied requirements" })).toContainText("No active requirements");
  await checks.getByText(/^Inactive or unresolved references/).click();
  for (const rule of atomicRules) {
    const row = checks.locator(".configuration-policy-check").filter({ hasText: rule });
    await expect(row).toContainText("Policy conditions do not activate this requirement in this scope.");
    await expect(row).toContainText("Out of scope");
  }
  await expect(checks.getByText("STATE-009", { exact: true })).toHaveCount(0);
  await expect(checks).not.toContainText("passed");
  await page.screenshot({ path: testInfo.outputPath("atomic-selector-beside-state.png"), animations: "disabled" });
  await policy.getByRole("tab", { name: "Preview change", exact: true }).click();
  const preview = policy.getByRole("region", { name: "Decision change preview", exact: true });
  await preview.getByRole("combobox", { name: "Proposed choice", exact: true }).selectOption("directory");
  await expect(preview.getByRole("status")).toContainText("Proposal ready · requirements changed");
  const enable = preview.getByRole("region", { name: "Enable requirements", exact: true });
  for (const rule of atomicRules) await expect(enable.getByText(rule, { exact: true })).toBeVisible();
  await expect(preview.getByRole("region", { name: "Configuration diff", exact: true })).toContainText("architecture.features.orders.decisions.ui-state-selectors");
  await expect(preview).toContainText("configuration not written · checks not run · no pass result");
  await expect(preview.getByRole("button", { name: /^(apply|run)/i })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("atomic-selector-preview.png"), animations: "disabled" });
  await configuration.getByRole("button", { name: "Back to configuration", exact: true }).click();
  await expect(control).toContainText("Beside state");
  await page.getByRole("button", { name: "Contract changes", exact: true }).click();
  const history = page.getByRole("dialog", { name: "Contract changes", exact: true });
  await expect(history.getByRole("button", { name: /^Inspect edit \d+$/ })).toHaveCount(initialEdits);
  await page.keyboard.press("Escape");

  await control.click();
  await page.getByRole("radiogroup", { name: "UI state selectors", exact: true }).getByRole("radio", { name: "Selectors directory", exact: true }).click();
  await expect(control).toContainText("Selectors directory");
  await decision.getByRole("button", { name: "Policy effects for UI state selectors", exact: true }).click();
  await policy.getByRole("tab", { name: /^Linked checks/ }).click();
  for (const rule of atomicRules) {
    const row = checks.locator(".configuration-policy-check").filter({ hasText: rule });
    await expect(row).toContainText("Applicable · Enabled · error · Not run");
    await expect(row).toContainText("feature: orders");
    await expect(row).not.toContainText("billing");
  }
  await expect(checks).not.toContainText("ARCH-029");
  await expect(checks).not.toContainText("passed");
  await page.screenshot({ path: testInfo.outputPath("atomic-selector-linked-checks.png"), animations: "disabled" });
  await policy.getByRole("tab", { name: "Preview change", exact: true }).click();
  await preview.getByRole("combobox", { name: "Proposed choice", exact: true }).selectOption("colocated");
  const disable = preview.getByRole("region", { name: "Disable requirements", exact: true });
  for (const rule of atomicRules) await expect(disable.getByText(rule, { exact: true })).toBeVisible();
  await configuration.getByRole("button", { name: "Back to configuration", exact: true }).click();
  await expect(control).toContainText("Selectors directory");
});
