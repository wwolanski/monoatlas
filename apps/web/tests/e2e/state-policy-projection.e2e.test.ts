/*
 * @scenario-id web-state-policy-projection
 * @targets application:web
 * @scenario projects and compares the actual state strategy through the existing policy interface
 * @flow Desktop browser interaction → rendered MonoAtlas workspace → observed result.
 * @expect projects and compares the actual state strategy through the existing policy interface
 */

import { expect, test, type Locator, type Page } from "@playwright/test";
import { setSwitchState } from "./helpers.js";

async function openSettings(page: Page, module: string): Promise<Locator> {
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  const category = configuration.getByRole("tab", { name: "State", exact: true });
  if (await category.getAttribute("aria-selected") !== "true") await category.click();
  const settings = configuration.getByRole("complementary", { name: `${module} settings`, exact: true });
  if (!await settings.count()) await configuration.getByRole("button", { name: `Configure ${module}`, exact: true }).click();
  return settings;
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

test("projects and compares the actual state strategy through the existing policy interface", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("complementary", { name: "Configuration", exact: true }).getByRole("tab", { name: "State", exact: true }).click();
  await setSwitchState(page, "Feature UI state", true);
  const settings = await openSettings(page, "Feature UI state");
  const engine = settings.locator(`[data-decision-id="ui-state-engine"]`);
  await engine.getByRole("combobox").click();
  await page.getByRole("radiogroup", { name: "Shared UI state implementation", exact: true }).getByRole("radio", { name: "Zustand v5", exact: true }).click();
  const opener = page.getByRole("button", { name: "Contract changes", exact: true });
  await opener.click();
  const history = page.getByRole("dialog", { name: "Contract changes", exact: true });
  await expect(history).toContainText("2 edits");
  const edit = history.getByRole("button", { name: "Inspect edit 2", exact: true });
  const { details } = await expandEdit(history, edit);
  const affected = details.getByRole("button", { name: /^Inspect .* change \d+$/ });
  const affectedCount = await affected.count();
  expect(affectedCount).toBeGreaterThan(1);
  const search = history.getByRole("searchbox", { name: "Search contract changes", exact: true });
  await search.fill("Zustand subscription strategy");
  await expect(edit).toBeVisible();
  await expect(edit.locator(`xpath=ancestor::tr[1]`)).toContainText("Shared UI state implementation");
  await expect(details.getByRole("table", { name: "Affected contracts for edit 2", exact: true })).toBeVisible();
  await expect(affected).toHaveCount(affectedCount);
  await search.clear();
  await page.keyboard.press("Escape");
  await expect(history).toHaveCount(0);

  const strategy = settings.locator(`[data-decision-id="ui-state-subscriptions"]`);
  const control = strategy.getByRole("combobox");
  await control.click();
  await page.getByRole("radiogroup", { name: "Zustand subscription strategy", exact: true }).getByRole("radio", { name: "Selected snapshots", exact: true }).click();
  await strategy.getByRole("button", { name: "Policy effects for Zustand subscription strategy", exact: true }).click();
  const effects = settings.getByRole("region", { name: "Policy effects for Zustand subscription strategy", exact: true });
  await expect(effects.locator(`[data-testid='configuration-policy-current-choice']`)).toContainText("Selected snapshots");
  await expect(effects.getByRole("radiogroup")).toHaveCount(0);
  await effects.getByRole("tab", { name: /^Linked checks/ }).click();
  await expect(effects.getByRole("button", { name: /^Read ZUSTAND-003:/ })).toBeVisible();
  const inactiveCheck = effects.locator(`[data-testid='configuration-policy-check'][data-rule-id="ZUSTAND-003"]`);
  await expect(inactiveCheck).toHaveAttribute("data-state", "inactive");
  await expect(inactiveCheck).toContainText("Not required for this choice.");
  await effects.getByRole("tab", { name: /^Policy effects/ }).click();
  await effects.getByRole("button", { name: "Show Zustand subscription strategy in structure", exact: true }).click();
  const projection = page.getByRole("region", { name: "Policy projection", exact: true });
  await expect(projection).toContainText("Zustand subscription strategy");
  await expect(projection).toContainText("orders");
  await expect(projection).not.toContainText("selected snapshots");
  await settings.getByRole("button", { name: "Close policy effects", exact: true }).click();
  const paths = await page.getByTestId("file-select").evaluateAll((entries) => entries.map((entry) => entry.getAttribute("aria-label")));
  await control.click();
  await page.getByRole("radiogroup", { name: "Zustand subscription strategy", exact: true }).getByRole("radio", { name: "Atomic reads", exact: true }).click();
  const contractChanges = page.getByRole("button", { name: "Contract changes", exact: true });
  await contractChanges.click();
  const changes = page.getByRole("dialog", { name: "Contract changes", exact: true });
  const editLatest = changes.getByRole("button", { name: /^Inspect edit \d+$/ }).first();
  const { details: latestDetails } = await expandEdit(changes, editLatest);
  const change = latestDetails.getByRole("button", { name: /^Inspect Zustand subscription strategy change \d+$/ }).first();
  await change.click();
  await expect(change).toHaveAttribute("aria-expanded", "true");
  const detailsId = await change.getAttribute("aria-controls");
  const changeDetails = latestDetails.locator(`[id="${detailsId}"]`);
  await expect(changeDetails).toContainText("Selected snapshots");
  await expect(changeDetails).toContainText("Atomic reads");
  await page.keyboard.press("Escape");
  await expect(changes).toHaveCount(0);
  await expect(projection).toContainText("Zustand subscription strategy");
  expect(await page.getByTestId("file-select").evaluateAll((entries) => entries.map((entry) => entry.getAttribute("aria-label")))).toEqual(paths);
  const path = "client/src/features/orders/ui/components";
  await page.getByRole("textbox", { name: "Search structure" }).fill(path);
  await page.getByRole("button", { name: `Inspect ${path}`, exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  const checks = inspector.getByRole("tabpanel", { name: "Checks" });
  await expect(checks.locator(`details`).filter({ hasText: "Why ZUSTAND-003 applies" })).toHaveCount(0);
  await expect(checks.getByText("Why ZUSTAND-003 applies", { exact: true })).toHaveCount(0);
  await checks.getByRole("button", { name: "Why ZUSTAND-003 applies", exact: true }).click();
  await inspector.getByRole("tab", { name: "Rule inspector", exact: true }).click();
  const explanation = inspector.locator(`[data-testid='rule-inspector-content']`);
  await expect(explanation).toContainText("The actual store uses atomic subscriptions.");
  await explanation.getByRole("button", { name: "Configure Zustand subscription strategy", exact: true }).click();
  await expect(control).toBeFocused();
});
