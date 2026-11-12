/*
 * @scenario-id web-global-styles-configuration
 * @targets application:web
 * @scenario exposes repository global styles and single/split organization in the UI
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect exposes repository global styles and single/split organization in the UI
 */

import { expect, test } from "@playwright/test";

test("exposes repository global styles and single/split organization in the UI", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();

  const card = configuration.getByRole("group", { name: "Global style entry", exact: true });
  await expect(card).toBeVisible();
  const enabled = card.getByRole("switch", { name: "Global styles", exact: true });
  await expect(enabled).toBeChecked();
  await enabled.click();
  await expect(enabled).not.toBeChecked();
  await enabled.click();
  await expect(enabled).toBeChecked();

  const organization = card.getByRole("combobox", { name: "Global style organization", exact: true });
  await expect(organization).toContainText("Single file");
  await organization.click();
  await page.getByRole("radio", { name: "Split files", exact: true }).click();
  await expect(organization).toContainText("Split files");
  await page.screenshot({ path: testInfo.outputPath("global-styles-configuration.png"), animations: "disabled" });
});
