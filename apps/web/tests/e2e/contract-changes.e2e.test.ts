/*
 * @scenario-id web-contract-changes
 * @targets application:web
 * @scenario starts with an empty contract change history
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect starts with an empty contract change history
 */

import { expect, test, type Locator, type Page } from "@playwright/test";
import { selectRepositorySeedSettings } from "./helpers.js";

async function category(page: Page, name: string): Promise<void> {
  await page.getByRole("tablist", { name: "Configuration categories" }).getByRole("tab", { name, exact: true }).click();
}

async function choose(page: Page, label: string, value: string): Promise<void> {
  const trigger = page.getByRole("combobox", { name: label, exact: true });
  if ((await trigger.textContent())?.trim() === value) return;
  await trigger.click();
  await page.getByRole("radiogroup", { name: label, exact: true }).getByRole("radio", { name: value, exact: true }).click();
  await expect(trigger).toContainText(value);
}

async function openChanges(page: Page) {
  await page.getByRole("button", { name: "Contract changes", exact: true }).click();
  return page.getByRole("dialog", { name: "Contract changes", exact: true });
}

async function expandEdit(dialog: Locator, edit: Locator) {
  const revision = (await edit.getAttribute("aria-label"))?.match(/^Inspect edit (\d+)$/)?.[1];
  expect(revision).toBeTruthy();
  await edit.click();
  await expect(edit).toHaveAttribute("aria-expanded", "true");
  const detailsId = await edit.getAttribute("aria-controls");
  const details = dialog.locator(`[id="${detailsId}"]`);
  await expect(details.getByRole("table", { name: `Affected contracts for edit ${revision}`, exact: true })).toBeVisible();
  return { details, revision: revision as string };
}

test("starts with an empty contract change history", async ({ page }) => {
  await page.goto("/structure");
  const dialog = await openChanges(page);
  await expect(dialog.getByRole("table", { name: "Contract change history", exact: true })).toBeVisible();
  await expect(dialog.getByText("No contract changes yet", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Inspect edit \d+$/ })).toHaveCount(0);
});

test("keeps changed comparisons newest first across reopen and view changes", async ({ page }) => {
  await page.goto("/structure");
  await category(page, "UI");
  await page.getByRole("button", { name: "Configure React UI", exact: true }).click();
  await choose(page, "React local state policy", "Components + presentation hooks");
  await choose(page, "React local state policy", "Components only");

  const dialog = await openChanges(page);
  const edits = dialog.getByRole("button", { name: /^Inspect edit \d+$/ });
  await expect(edits).toHaveCount(2);
  const labels = await edits.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") ?? button.textContent ?? ""));
  const revisions = labels.map((label) => Number(label.match(/^Inspect edit (\d+)$/)?.[1]));
  expect(revisions.every(Number.isFinite)).toBe(true);
  expect(new Set(revisions).size).toBe(2);
  expect(revisions).toEqual([...revisions].sort((a, b) => b - a));
  await expect(dialog.getByRole("button", { name: /^Inspect .* change \d+$/ })).toHaveCount(0);
  const { details } = await expandEdit(dialog, edits.first());
  const localStateChange = details.getByRole("button", { name: /^Inspect Presentation hook local state change \d+$/ });
  await expect(localStateChange).toBeVisible();
  await localStateChange.click();
  const effectDetailsId = await localStateChange.getAttribute("aria-controls");
  const effectDetails = details.locator(`[id="${effectDetailsId}"]`);
  await expect(effectDetails).toContainText("Components + presentation hooks");

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  const reopened = await openChanges(page);
  const reopenedEdits = reopened.getByRole("button", { name: /^Inspect edit \d+$/ });
  await expect(reopenedEdits).toHaveCount(labels.length);
  expect(await reopenedEdits.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") ?? button.textContent ?? ""))).toEqual(labels);
  await expect(reopened).toContainText("Components + presentation hooks");
  await expect(reopened).toContainText("Components only");
});

test("opens per-location details and other disclosures, then Escape restores focus", async ({ page }) => {
  await page.goto("/structure");
  await category(page, "UI");
  await page.getByRole("button", { name: "Configure React UI", exact: true }).click();
  await choose(page, "React local state policy", "Components + presentation hooks");

  const opener = page.getByRole("button", { name: "Contract changes", exact: true });
  await opener.focus();
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Contract changes", exact: true });
  const edit = dialog.getByRole("button", { name: /^Inspect edit \d+$/ }).first();
  const { details } = await expandEdit(dialog, edit);
  const change = details.getByRole("button", { name: /^Inspect Presentation hook local state change \d+$/ }).first();
  await expect(change).toHaveAttribute("aria-expanded", "false");
  const row = change.locator(`xpath=ancestor::tr[1]`);
  await change.click();
  await expect(change).toHaveAttribute("aria-expanded", "true");
  const detailsId = await change.getAttribute("aria-controls");
  const detailRow = details.locator(`[id="${detailsId}"]`);
  const decisionMark = page.locator(`[data-decision-id="ui-local-state"]`).getByTestId("module-decision-mark");
  const effectMark = row.getByTestId("contract-history-identity").locator(`[data-identity-mark]`);
  await expect(effectMark).toHaveAttribute("data-color", await decisionMark.getAttribute("data-color") ?? "");
  await expect(effectMark.locator(`svg`)).toHaveAttribute("data-icon", await decisionMark.locator(`svg`).getAttribute("data-icon") ?? "");

  const conditions = detailRow.locator(`details`).filter({ hasText: "Conditions by location" });
  await expect(conditions).toHaveJSProperty("open", false);
  await conditions.getByText("Conditions by location", { exact: true }).click();
  await expect(conditions).toHaveJSProperty("open", true);
  await expect(conditions).toContainText("Before");
  await expect(conditions).toContainText("After");
  await expect(conditions).toContainText("client/src/features/orders/ui");

  for (const name of ["Locations and permissions", "Value sources", "Related checks"]) {
    const disclosure = detailRow.locator(`details`).filter({ hasText: name });
    await expect(disclosure).toHaveJSProperty("open", false);
    await disclosure.getByText(name, { exact: true }).click();
    await expect(disclosure).toHaveJSProperty("open", true);
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("does not record semantically unchanged feature and starter selections", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("textbox", { name: "New feature name", exact: true }).fill("billing");
  await page.getByRole("button", { name: "Add feature", exact: true }).click();
  const dialog = await openChanges(page);
  const history = dialog.getByRole("button", { name: /^Inspect edit \d+$/ });
  const initialCount = await history.count();
  expect(initialCount).toBeGreaterThan(0);
  await page.keyboard.press("Escape");

  await selectRepositorySeedSettings(page);
  await page.getByLabel("Seed target feature", { exact: true }).selectOption("billing");
  await page.getByRole("checkbox", { name: "Include neutral starter files", exact: true }).uncheck();

  const reopened = await openChanges(page);
  await expect(reopened.getByRole("button", { name: /^Inspect edit \d+$/ })).toHaveCount(initialCount);
});

test("keeps contract history available in Seed output and Architecture contract views", async ({ page }) => {
  await page.goto("/structure");
  for (const view of ["Seed output", "Architecture contract"]) {
    await page.getByRole("button", { name: view, exact: true }).click();
    await expect(page.getByRole("button", { name: "Contract changes", exact: true })).toBeVisible();
  }
});
