import { expect, test } from "@playwright/test";

test("previews a configuration-only decision through its dedicated page", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "Application", exact: true }).click();
  const control = configuration.getByRole("combobox", { name: "Use-case organization", exact: true });
  await expect(control).toContainText("Use cases together");
  const trigger = configuration.getByRole("button", { name: "Policy effects for Use-case organization", exact: true });
  await trigger.click();
  const decision = configuration.getByRole("region", { name: "Policy effects for Use-case organization", exact: true });
  await expect(decision.getByRole("heading", { name: "Use-case organization", exact: true })).toBeFocused();
  await expect(decision).toContainText("No policy effects are declared for this decision.");
  await expect(decision.locator('[aria-current="true"]')).toContainText("Use cases together");
  await decision.getByRole("tab", { name: /^Linked checks/ }).click();
  await expect(decision).toContainText("No linked checks are declared for this decision.");
  await decision.getByRole("tab", { name: "Preview change", exact: true }).click();
  const preview = decision.getByRole("region", { name: "Decision change preview", exact: true });
  await preview.getByRole("combobox", { name: "Proposed choice", exact: true }).selectOption("read-write");
  await expect(preview.getByRole("status")).toContainText("Proposal ready · config only");
  await expect(preview.getByRole("region", { name: "Configuration diff", exact: true })).toContainText("architecture.features.orders.decisions.use-case-organization");
  await expect(preview.getByRole("region", { name: "Enable requirements", exact: true })).toContainText("0 applications");
  await page.screenshot({ path: testInfo.outputPath("m5-config-only-decision.png"), animations: "disabled" });
  await configuration.getByRole("button", { name: "Back to configuration", exact: true }).click();
  await expect(trigger).toBeFocused();
  await expect(control).toContainText("Use cases together");
});
