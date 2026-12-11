/*
 * @scenario-id web-explorer-toolbar
 * @targets application:web
 * @scenario shows policy projection help in an information tooltip
 * @flow Desktop browser interaction → rendered MonoAtlas workspace → observed result.
 * @expect shows policy projection help in an information tooltip
 */

import { expect, test } from "@playwright/test";

for (const width of [1440, 2560]) {
  test(`keeps explorer controls visible and the inspection legend on one line at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/structure");
    const explorer = page.getByRole("main", { name: "Repository explorer" });
    const controls = explorer.getByRole("region", { name: "Explorer controls" });
    const toolbar = page.getByTestId("workspace-toolbar");
    const toolbarBefore = await toolbar.boundingBox();
    const search = page.getByLabel("Search structure", { exact: true });
    const searchBefore = await search.boundingBox();
    await page.getByRole("button", { name: "Show allowed imports from client/src/features/orders/ui", exact: true }).click();
    const inspection = explorer.getByTestId("inspection-heading");
    await expect(inspection).toContainText("Inspecting:");
    await expect(inspection).toContainText("Imports from client/src/features/orders/ui");
    expect(await toolbar.boundingBox()).toEqual(toolbarBefore);
    expect(await search.boundingBox()).toEqual(searchBefore);
    await expect(controls.getByTestId("inspection-heading")).toBeInViewport();

    const legend = controls.getByRole("region", { name: "Import direction highlights" });
    const badgeRows = await legend.locator(`[data-policy-status]`).evaluateAll((badges) => badges.map((badge) => badge.getBoundingClientRect().y));
    expect(badgeRows.length).toBeGreaterThan(1);
    expect(Math.max(...badgeRows) - Math.min(...badgeRows)).toBeLessThanOrEqual(1);
    const infoButton = legend.getByRole("button", { name: "About import highlights", exact: true });
    await infoButton.hover();
    await expect(page.getByRole("tooltip")).toContainText("Dimmed destinations are blocked.");
    await page.keyboard.press("Escape");

    await explorer.getByRole("button", { name: "Expand all", exact: true }).click();
    const scrollArea = page.getByTestId("workspace-content");
    await expect.poll(() => scrollArea.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(700);
    const controlsBefore = await controls.boundingBox();
    await scrollArea.evaluate((element) => { element.scrollTop = 700; });
    await expect.poll(() => scrollArea.evaluate((element) => element.scrollTop)).toBeGreaterThan(600);
    const controlsAfter = await controls.boundingBox();
    expect(Math.abs(controlsAfter!.y - controlsBefore!.y)).toBeLessThanOrEqual(1);
    await expect(explorer.getByRole("button", { name: "Expand all", exact: true })).toBeInViewport();
    await expect(legend).toBeInViewport();
    await expect(inspection).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`sticky-explorer-${width}.png`) });
  });
}

test("shows policy projection help in an information tooltip", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("tablist", { name: "Configuration categories" }).getByRole("tab", { name: "UI", exact: true }).click();
  await page.getByRole("button", { name: "Configure React UI", exact: true }).click();
  const decision = page.locator(`[data-decision-id="ui-hooks"]`);
  await decision.getByRole("button", { name: "Policy effects for Presentation hooks placement", exact: true }).click();
  const effects = page.getByRole("region", { name: "Policy effects for Presentation hooks placement", exact: true });
  await effects.getByRole("button", { name: "Show React local state ownership in structure", exact: true }).click();
  const explorer = page.getByRole("main", { name: "Repository explorer" });
  await expect(explorer.getByTestId("inspection-heading")).toContainText("React local state ownership");
  const legend = explorer.getByRole("region", { name: "Policy projection", exact: true });
  await legend.getByRole("button", { name: "About policy permissions", exact: true }).hover();
  await expect(page.getByRole("tooltip")).toContainText("Red marks restrictions; dimmed locations are outside this policy.");
});

test("aligns the explorer actions and legend at 2560px", async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1000 });
  await page.goto("/structure");
  await page.getByRole("button", { name: "Show allowed imports from client/src/features/orders/ui", exact: true }).click();
  const controls = page.getByRole("main", { name: "Repository explorer" }).getByRole("region", { name: "Explorer controls" });
  const actionsBox = await controls.getByTestId("explorer-actions").boundingBox();
  const legendBox = await controls.getByRole("region", { name: "Import direction highlights" }).getByTestId("projection-legend-row").boundingBox();
  expect(Math.abs(actionsBox!.y + actionsBox!.height / 2 - legendBox!.y - legendBox!.height / 2)).toBeLessThanOrEqual(1);
});
