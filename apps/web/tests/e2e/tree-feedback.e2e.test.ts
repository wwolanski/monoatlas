/*
 * @scenario-id web-tree-feedback
 * @targets application:web
 * @scenario highlights for two seconds, then slides removed rows left before closing the gap
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect highlights for two seconds, then slides removed rows left before closing the gap
 */

import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

import { collapseTreePath, expandTreePath, setSwitchState } from "./helpers.js";

const application = "client/src/features/orders/application";
const state = `${application}/state`;
const row = (page: Page, path: string) => page.getByRole("button", { name: `Inspect ${path}`, exact: true }).locator(`..`);

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-01-01T10:00:00Z") });
  await page.goto("/structure.html");
  await page.getByRole("tab", { name: "State", exact: true }).click();
  await page.clock.pauseAt(new Date("2026-01-01T11:00:00Z"));
  await setSwitchState(page, "Feature application state", false);
  await page.clock.runFor(3000);
  await expect(row(page, state)).toHaveCount(0);
  await expect(row(page, `${state}/store`)).toHaveCount(0);
  await expect(row(page, `${state}/store/store.ts`)).toHaveCount(0);
});

test("highlights for two seconds, then slides removed rows left before closing the gap", async ({ page }) => {
  await expect(page.locator(`[data-testid='file-change-highlight']`)).toHaveCount(0);
  await expandTreePath(page, application);
  await setSwitchState(page, "Feature application state", true);
  await expect(row(page, state).locator(`[data-change-kind='added']`)).toHaveCount(1);
  await expect(row(page, state).locator(`[data-testid='file-new-marker']`)).toHaveCount(0);
  await expect(row(page, state).locator(`[data-change-kind='added']`)).toHaveCSS("animation-duration", "2s");
  await page.clock.runFor(1999);
  await expect(row(page, state).locator(`[data-change-kind='added']`)).toHaveCount(1);
  await page.clock.runFor(1);
  await expect(row(page, state).locator(`[data-testid='file-change-highlight']`)).toHaveCount(0);
  // Let the structural tree finish its position transition before measuring the gap.
  await page.clock.runFor(240);

  const followingRow = row(page, `${application}/use-cases`);
  const beforeRemoval = await followingRow.evaluate((element) => element.getBoundingClientRect().top);
  const removedTop = await row(page, state).evaluate((element) => element.getBoundingClientRect().top);
  await setSwitchState(page, "Feature application state", false);
  await expect(row(page, state).locator(`[data-change-kind='removed']`)).toHaveCount(1);
  await expect(row(page, state).locator(`[data-testid='file-name']`)).toHaveCSS("transition-duration", "2s");
  await expect(row(page, state).getByRole("button", { name: `Inspect ${state}`, exact: true })).toBeDisabled();
  await page.clock.runFor(2000);
  await expect(row(page, state)).toHaveCount(0);
  await page.clock.runFor(80);
  // The deleted row exits before the surrounding rows close its gap.
  expect(await followingRow.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(beforeRemoval, 0);
  const departing = page.getByTestId("file-tree-item").filter({ has: page.locator(`[aria-label="Inspect ${state}"]`) });
  expect(await departing.evaluate((element) => new DOMMatrix(getComputedStyle(element).transform).m41)).toBeLessThan(0);
  await page.clock.runFor(148);
  const duringRemoval = await followingRow.evaluate((element) => element.getBoundingClientRect().top);
  await page.clock.runFor(240);
  const afterRemoval = await followingRow.evaluate((element) => element.getBoundingClientRect().top);
  expect(duringRemoval).toBeLessThan(beforeRemoval);
  expect(duringRemoval).toBeGreaterThan(afterRemoval);
  // The following row takes the space occupied by the complete state subtree.
  expect(afterRemoval).toBeCloseTo(removedTop, 0);
});

test("notifies the nearest visible folder and keeps NEW until the new row is hovered", async ({ page }) => {
  await collapseTreePath(page, application);
  await page.clock.runFor(200);
  await setSwitchState(page, "Feature application state", true);
  await expect(row(page, application).locator(`[data-change-kind='added']`)).toHaveCount(1);
  await expect(row(page, state)).toHaveCount(0);
  await page.clock.runFor(2000);
  await expect(row(page, application).locator(`[data-testid='file-change-highlight']`)).toHaveCount(0);
  await page.getByRole("button", { name: `Expand ${application}`, exact: true }).click();
  await expect(row(page, state).locator(`[data-testid='file-new-marker']`)).toHaveText("NEW");
  await page.clock.runFor(5000);
  await expect(row(page, state).locator(`[data-testid='file-new-marker']`)).toHaveText("NEW");
  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  await page.getByRole("button", { name: "Seed output", exact: true }).click();
  await page.clock.runFor(200);
  await expect(row(page, state).locator(`[data-testid='file-new-marker']`)).toHaveText("NEW");
  await row(page, state).hover();
  await expect(row(page, state).locator(`[data-testid='file-new-marker']`)).toHaveCount(0);
  await page.getByRole("button", { name: `Collapse ${application}`, exact: true }).click();
  await page.clock.runFor(200);
  await page.getByRole("button", { name: `Expand ${application}`, exact: true }).click();
  await page.clock.runFor(200);
  await expect(row(page, state).locator(`[data-testid='file-new-marker']`)).toHaveCount(0);
  await page.getByRole("button", { name: `Collapse ${application}`, exact: true }).click();
  await setSwitchState(page, "Feature application state", false);
  await expect(row(page, application).locator(`[data-change-kind='removed']`)).toHaveCount(1);
  await page.getByRole("button", { name: `Expand ${application}`, exact: true }).click();
  await expect(row(page, state)).toHaveCount(0);
});

test("searching, expanding and switching views do not create change notifications", async ({ page }) => {
  await page.getByRole("button", { name: "Collapse all", exact: true }).click();
  await page.getByRole("textbox", { name: "Search structure" }).fill("state");
  await page.getByRole("textbox", { name: "Search structure" }).fill("");
  await page.getByRole("button", { name: "Expand all", exact: true }).click();
  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  await page.getByRole("button", { name: "Seed output", exact: true }).click();
  await page.clock.runFor(200);
  await expect(page.locator(`[data-testid='file-change-highlight'], [data-testid='file-new-marker']`)).toHaveCount(0);
});

test("animates row positions on collapse and expand, and handles an interrupted transition", async ({ page }) => {
  const source = row(page, "client");
  const position = async (): Promise<number> => source.evaluate((element) => element.getBoundingClientRect().top);
  await page.getByRole("button", { name: "Expand .repoatlas", exact: true }).click();
  await page.clock.runFor(240);
  const start = await position();
  await page.getByRole("button", { name: "Collapse .repoatlas", exact: true }).click();
  await page.clock.runFor(48);
  const middle = await position();
  await page.clock.runFor(200);
  const end = await position();
  expect(start - end).toBeGreaterThan(100);
  expect(middle).toBeLessThan(start);
  expect(middle).toBeGreaterThan(end);

  await page.getByRole("button", { name: "Expand .repoatlas", exact: true }).click();
  await page.clock.runFor(48);
  const expanding = await position();
  expect(expanding).toBeGreaterThan(end);
  expect(expanding).toBeLessThan(start);
  await page.getByRole("button", { name: "Collapse .repoatlas", exact: true }).dispatchEvent("click");
  await page.clock.runFor(240);
  expect(await position()).toBeCloseTo(end, 0);
  await expect(page.getByRole("button", { name: "Inspect .repoatlas/config.yaml", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Expand .repoatlas", exact: true }).click();
  await page.clock.runFor(240);
  expect(await position()).toBeCloseTo(start, 0);
  await expect(page.getByRole("button", { name: "Inspect .repoatlas/config.yaml", exact: true })).toHaveCount(1);

  await page.getByRole("tab", { name: "Application", exact: true }).click();
  await setSwitchState(page, "Ports and adapters", true);
  await page.getByRole("tab", { name: "State", exact: true }).click();
  await expandTreePath(page, application);
  await page.clock.runFor(240);
  await expandTreePath(page, `${application}/ports`);
  await page.clock.runFor(240);
  const workspace = page.getByTestId("workspace-content");
  await workspace.evaluate((element) => { element.scrollTop = 300; });
  const following = row(page, `${application}/use-cases`);
  const beforeScrollCollapse = await following.evaluate((element) => element.getBoundingClientRect().top);
  await page.getByRole("button", { name: `Collapse ${application}/ports`, exact: true }).click();
  await page.clock.runFor(48);
  const duringScrollCollapse = await following.evaluate((element) => element.getBoundingClientRect().top);
  await page.clock.runFor(240);
  const afterScrollCollapse = await following.evaluate((element) => element.getBoundingClientRect().top);
  expect(beforeScrollCollapse - afterScrollCollapse).toBeCloseTo(35, 0);
  expect(duringScrollCollapse).toBeLessThan(beforeScrollCollapse);
  expect(duringScrollCollapse).toBeGreaterThan(afterScrollCollapse);
  expect(await workspace.evaluate((element) => element.scrollTop)).toBe(300);
});

test("respects reduced motion while keeping two-second feedback", async ({ page }) => {
  await page.clock.resume();
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Mount with the user's preference, as Motion reads it when subscribing.
  await page.reload();
  await page.getByRole("tab", { name: "State", exact: true }).click();
  await page.clock.pauseAt(new Date("2026-01-01T12:00:00Z"));
  await setSwitchState(page, "Feature application state", false);
  await page.clock.runFor(3000);
  await expandTreePath(page, application);
  await setSwitchState(page, "Feature application state", true);
  await expect(row(page, state).locator(`[data-change-kind='added']`)).toHaveCSS("animation-name", "none");
  await page.clock.runFor(2000);
  await expect(page.locator(`[data-testid='file-change-highlight']`)).toHaveCount(0);
  await page.getByRole("button", { name: "Expand .repoatlas", exact: true }).click();
  await page.clock.runFor(240);
  await page.getByRole("button", { name: "Collapse .repoatlas", exact: true }).click();
  await page.clock.runFor(32);
  await expect(row(page, "client").locator(`..`)).toHaveCSS("transform", "none");
});
