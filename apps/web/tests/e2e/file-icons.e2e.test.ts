/*
 * @scenario-id web-file-icons
 * @targets application:web
 * @scenario customize a Structure file icon by extension
 * @flow Select a file → choose an icon → switch views → reload → reset the extension.
 * @expect Files sharing the extension update together, existing folder overrides survive, and the default can be restored.
 */

import { expect, test } from "@playwright/test";

test("applies, saves and resets a file icon per extension", async ({ page }) => {
  await page.goto("/structure");
  await page.evaluate(() => window.localStorage.setItem("monoatlas.structure.folder-icons.v1", JSON.stringify({ app: "docs" })));
  await page.reload();
  const tree = page.getByRole("list", { name: "Repository paths" });
  const path = (name: string) => tree.getByRole("button", { name: `Inspect ${name}`, exact: true });
  const main = path("client/src/app/main.ts");
  const mainIcon = main.locator("[data-file-icon]");
  const routesIcon = path("client/src/app/routes/routes.ts").locator("[data-file-icon]");
  const yamlIcon = path(".monoatlas/config.yaml").locator("[data-file-icon]");
  const appIcon = path("client/src/app").locator("[data-folder-icon]");
  const packageIcon = path("client/package.json").locator("[data-file-icon]");
  const tsconfig = path("client/tsconfig.json");
  const jsonIcon = tsconfig.locator("[data-file-icon]");
  const panel = page.getByRole("complementary", { name: "Inspector", exact: true });
  const openPicker = page.getByRole("button", { name: "Structure icons", exact: true });
  const picker = page.getByRole("dialog", { name: "Structure icons", exact: true });
  const expand = page.getByRole("button", { name: "Expand all", exact: true });

  await expand.click();
  await expect(mainIcon).toHaveAttribute("data-file-icon", "typescript");
  await expect(yamlIcon).toHaveAttribute("data-file-icon", "yaml");
  await expect(appIcon).toHaveAttribute("data-folder-icon", "docs");
  await expect(packageIcon).toHaveAttribute("data-file-icon", "npm");
  await expect(jsonIcon).toHaveAttribute("data-file-icon", "json");
  await expect(path(".gitignore").locator("[data-file-icon]")).toHaveAttribute("data-file-icon", "git");

  await tsconfig.click();
  await openPicker.click();
  await expect(picker.getByRole("combobox", { name: "File type" })).toHaveText(".json");
  await picker.getByRole("button", { name: "markdown", exact: true }).click();
  await picker.getByRole("button", { name: "Close structure icons" }).click();
  await expect(jsonIcon).toHaveAttribute("data-file-icon", "markdown");
  await expect(packageIcon).toHaveAttribute("data-file-icon", "npm");

  await expect.poll(() => mainIcon.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await main.click();
  await expect(panel.locator("[data-file-icon]")).toHaveAttribute("data-file-icon", "typescript");
  await openPicker.click();
  await expect(picker.getByRole("combobox", { name: "File type" })).toHaveText(".ts");
  await picker.getByRole("searchbox", { name: "Search icons" }).fill("javascript");
  await picker.getByRole("button", { name: "javascript", exact: true }).click();
  await picker.getByRole("button", { name: "Close structure icons" }).click();
  await expect(mainIcon).toHaveAttribute("data-file-icon", "javascript");
  await expect(routesIcon).toHaveAttribute("data-file-icon", "javascript");
  await expect(yamlIcon).toHaveAttribute("data-file-icon", "yaml");
  await expect(panel.locator("[data-file-icon]")).toHaveAttribute("data-file-icon", "javascript");

  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  await expand.click();
  await expect(mainIcon).toHaveAttribute("data-file-icon", "javascript");
  await page.reload();
  await expand.click();
  await expect(mainIcon).toHaveAttribute("data-file-icon", "javascript");
  await expect(appIcon).toHaveAttribute("data-folder-icon", "docs");
  await main.click();
  await openPicker.click();
  await picker.getByRole("button", { name: "Reset to default" }).click();
  await expect(picker.getByRole("button", { name: "typescript", exact: true })).toHaveAttribute("aria-pressed", "true");
  await picker.getByRole("button", { name: "Close structure icons" }).click();
  await expect(mainIcon).toHaveAttribute("data-file-icon", "typescript");
  await page.reload();
  await expand.click();
  await expect(mainIcon).toHaveAttribute("data-file-icon", "typescript");
  await expect(appIcon).toHaveAttribute("data-folder-icon", "docs");
});
