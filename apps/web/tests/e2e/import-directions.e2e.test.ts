/*
 * @scenario-id web-import-directions
 * @targets application:web
 * @scenario highlights allowed and forbidden destinations and clears by toggle or view change
 * @flow Desktop browser interaction → rendered MonoAtlas workspace → observed result.
 * @expect highlights allowed and forbidden destinations and clears by toggle or view change
 */

import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

import { expandTreePath, setSwitchState } from "./helpers.js";

const source = "client/src/features/orders/ui";
const allowed = "client/src/features/orders/domain";
const forbidden = "client/src/features/orders/infrastructure";
const row = (page: Page, path: string) => page.getByRole("button", { name: `Inspect ${path}`, exact: true }).locator(`..`);

test("highlights allowed and forbidden destinations and clears by toggle or view change", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("complementary", { name: "Configuration", exact: true }).getByRole("tab", { name: "State", exact: true }).click();
  await setSwitchState(page, "Feature application state", false);
  await setSwitchState(page, "Feature UI state", false);
  await page.getByRole("textbox", { name: "Search structure" }).fill(source);

  const sourceButton = page.getByRole("button", { name: `Show allowed imports from ${source}`, exact: true });
  await sourceButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Import direction highlights" })).toContainText(source);
  await page.getByRole("textbox", { name: "Search structure" }).fill("");
  await expect(row(page, allowed)).toHaveAttribute("data-import-status", "allowed");
  // UI also contains a pure model starter: application runtime imports depend on the source role.
  await expect(row(page, "client/src/features/orders/application")).toHaveAttribute("data-import-status", "conditional");
  await expect(row(page, forbidden)).toHaveAttribute("data-import-status", "forbidden");
  await row(page, allowed).locator(`[data-policy-status]`).hover();
  await expect(page.getByRole("tooltip")).toContainText("Imports from the selected source may target this location");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await row(page, forbidden).locator(`[data-policy-status]`).hover();
  await expect(page.getByRole("tooltip")).toContainText("Dimmed destinations cannot be imported from the selected source");
  await page.keyboard.press("Escape");

  await sourceButton.click();
  await expect(page.getByRole("region", { name: "Import direction highlights" })).toHaveCount(0);
  await sourceButton.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  await expect(page.getByRole("region", { name: "Import direction highlights" })).toHaveCount(0);
  await page.getByRole("button", { name: "Seed output", exact: true }).click();
  await expect(page.getByRole("region", { name: "Import direction highlights" })).toHaveCount(0);
});

test("clears an active source when configuration removes its directory", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("complementary", { name: "Configuration", exact: true }).getByRole("tab", { name: "State", exact: true }).click();
  await setSwitchState(page, "Feature application state", false);
  await setSwitchState(page, "Feature application state", true);
  await expandTreePath(page, "client/src/features/orders/application");

  const uiSourceButton = page.getByRole("button", { name: `Show allowed imports from ${source}`, exact: true });
  await uiSourceButton.click();
  const statePath = "client/src/features/orders/application/state";
  await expandTreePath(page, statePath);
  await expect(row(page, statePath)).toHaveAttribute("data-import-status", "conditional");

  const sourcePath = "client/src/features/orders/application/state/store";
  const sourceButton = page.getByRole("button", { name: `Show allowed imports from ${sourcePath}`, exact: true });
  await expect(sourceButton).toBeEnabled();
  await sourceButton.click();
  await expect(page.getByRole("region", { name: "Import direction highlights" })).toContainText(sourcePath);

  await setSwitchState(page, "Feature application state", false);
  await expect(page.getByRole("region", { name: "Import direction highlights" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Inspect ${sourcePath}`, exact: true })).toHaveCount(0);
});
