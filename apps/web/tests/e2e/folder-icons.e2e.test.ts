/*
 * @scenario-id explorer-folder-icons
 * @targets application:web
 * @scenario customize a Structure folder icon
 * @flow Select a folder → choose an icon → switch views → reload → reset the icon.
 * @expect The override affects the selected folder type, persists across reloads, and can be reset.
 */

import { expect, test } from "./test-fixtures.ts";

test("applies, saves and resets a folder icon across Structure views", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  const tree = page.getByRole("list", { name: "Repository paths" });
  const domain = tree.getByRole("button", { name: "Inspect client/src/features/orders/domain", exact: true });
  const icon = domain.locator("[data-folder-icon]");
  const sourceIcon = tree.getByRole("button", { name: "Inspect client/src", exact: true }).locator("[data-folder-icon]");
  const panel = page.getByRole("complementary", { name: "Inspector", exact: true });
  const openPicker = page.getByRole("button", { name: "Structure icons", exact: true });
  const picker = page.getByRole("dialog", { name: "Structure icons", exact: true });

  await expect(icon).toHaveAttribute("data-folder-icon", "blueprint");
  await expect(sourceIcon).toHaveAttribute("data-folder-icon", "src");
  await expect.poll(() => icon.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await domain.click();
  await expect(panel.locator("[data-folder-icon]")).toHaveAttribute("data-folder-icon", "blueprint");
  await openPicker.click();
  await expect(picker.getByRole("combobox", { name: "Folder type" })).toHaveText("domain/");
  await picker.getByRole("searchbox", { name: "Search icons" }).fill("script");
  await picker.getByRole("button", { name: "script", exact: true }).click();
  await expect(picker.getByRole("button", { name: "script", exact: true })).toHaveAttribute("aria-pressed", "true");
  await picker.getByRole("button", { name: "Close structure icons" }).click();
  await expect(icon).toHaveAttribute("data-folder-icon", "script");
  await expect(panel.locator("[data-folder-icon]")).toHaveAttribute("data-folder-icon", "script");
  await expect(sourceIcon).toHaveAttribute("data-folder-icon", "src");

  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  await expect(icon).toHaveAttribute("data-folder-icon", "script");
  await page.reload();
  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  await expect(icon).toHaveAttribute("data-folder-icon", "script");
  await domain.click();
  await openPicker.click();
  await picker.getByRole("button", { name: "Reset to default" }).click();
  await expect(picker.getByRole("button", { name: "blueprint", exact: true })).toHaveAttribute("aria-pressed", "true");
  await picker.getByRole("button", { name: "Close structure icons" }).click();
  await expect(icon).toHaveAttribute("data-folder-icon", "blueprint");
  await page.reload();
  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  await expect(icon).toHaveAttribute("data-folder-icon", "blueprint");
});
