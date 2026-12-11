/*
 * @scenario-id web-testing-policies
 * @targets application:web
 * @scenario saves a custom analyzer deviation through the test policies dialog
 * @flow Desktop browser interaction → guided policy editor → persisted repository design state.
 * @expect the custom rule identifier and affected path appear in the saved policy list
 */

import { expect, test } from "@playwright/test";
import { createRepositoryDesign, createSystemSeedDesign, createSystemSeedProject } from "@monoatlas/analyzer/architecture";

test("opens and saves a custom tracked rule deviation in the policy dialog", async ({ page }) => {
  await page.goto("/structure");
  const design = createRepositoryDesign(createSystemSeedProject(createSystemSeedDesign()).config);
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({
    name: "testing-system.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  await page.getByLabel("Active owner", { exact: true }).selectOption({ label: "Repository settings" });
  await page.getByRole("tab", { name: "Tests", exact: true }).click();

  const settings = page.getByRole("region", { name: "Test settings", exact: true });
  await settings.getByRole("button", { name: "Test policies", exact: true }).click();
  await page.getByRole("button", { name: /Tracked deviations/ }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "Add tracked deviation", exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Analyzer rule ID", { exact: true }).fill("CUSTOM-404");
  await dialog.getByRole("textbox", { name: "Affected path", exact: true }).fill("apps/client/src/auth.ts");
  await dialog.getByRole("textbox", { name: "Maintainer", exact: true }).fill("security");
  await dialog.getByRole("textbox", { name: "Tracking issue", exact: true }).fill("RA-404");
  await dialog.getByRole("textbox", { name: "Expires at (ISO date-time)", exact: true }).fill("2027-01-01T00:00:00Z");
  await dialog.getByRole("textbox", { name: "Reason for deviation", exact: true }).fill("Tracked for the authentication migration.");
  await dialog.getByRole("button", { name: "Save policy", exact: true }).click();

  await expect(page.getByRole("dialog")).toHaveCount(0);
  const savedDeviation = page.getByRole("article").filter({ hasText: "CUSTOM-404" });
  await expect(savedDeviation).toContainText("apps/client/src/auth.ts");
});
