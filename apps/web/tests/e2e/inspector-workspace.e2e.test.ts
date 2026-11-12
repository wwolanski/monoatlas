/*
 * @scenario-id web-inspector-workspace
 * @targets application:web
 * @scenario keeps check status inside the right-hand icon tooltip on hover and focus
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect keeps check status inside the right-hand icon tooltip on hover and focus
 */

import { expect, test } from "@playwright/test";

import { setSwitchState } from "./helpers.js";

test("keeps check status inside the right-hand icon tooltip on hover and focus", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  const checks = inspector.getByRole("region", { name: "Automated checks" });
  await expect(checks.getByText("Not run", { exact: true })).toHaveCount(0);
  await expect(checks.getByText("Control status", { exact: true })).toHaveCount(0);
  const row = checks.locator(`[data-testid='node-rule-row']`).filter({ has: page.getByRole("button", { name: /^Read BOUNDARY-003:/ }) });
  const rule = row.getByRole("button", { name: /^Read BOUNDARY-003:/ });
  const status = row.getByRole("button", { name: "Control status for BOUNDARY-003: Not run", exact: true });
  await expect(status).toHaveAttribute("data-status", "not-run");
  await expect(status.locator(`svg`)).toHaveClass(/lucide-clock-3/);
  const ruleBox = await rule.boundingBox();
  const statusBox = await status.boundingBox();
  expect(statusBox!.x).toBeGreaterThanOrEqual(ruleBox!.x + ruleBox!.width);
  await status.hover();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toContainText("BOUNDARY-003 · Not run");
  await expect(tooltip).toContainText("This check has not been run for this location.");
  await expect(tooltip).toContainText("Runtime configuration: unknown; path exception: unknown.");
  await page.screenshot({ path: testInfo.outputPath("check-status-tooltip.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(tooltip).toHaveCount(0);
  await page.mouse.move(0, 0);
  await status.focus();
  await expect(tooltip).toContainText("BOUNDARY-003 · Not run");
  await page.keyboard.press("Escape");
  await rule.click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("remembers the inspector tab across folders, files, a technical file and view switches", async ({ page }) => {
  await page.goto("/structure.html");
  await page.getByRole("tab", { name: "Application", exact: true }).click();
  await setSwitchState(page, "Ports and adapters", true);
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const tree = page.getByRole("main", { name: "Repository explorer" });
  const search = page.getByRole("textbox", { name: "Search structure" });
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  for (const path of ["client/src/features/orders/domain", "client/src/features/orders/application/ports/ports.ts"]) {
    await search.fill(path);
    await tree.getByRole("button", { name: `Inspect ${path}`, exact: true }).click();
    await expect(inspector.getByRole("tab", { name: /^Checks/ })).toHaveAttribute("aria-selected", "true");
    await expect(inspector.locator(`[data-testid='node-path']`)).toHaveText(path);
  }
  await inspector.getByRole("tab", { name: "Decisions", exact: true }).click();
  await search.fill("package.json");
  await tree.getByRole("button", { name: "Inspect package.json", exact: true }).click();
  await expect(inspector.getByRole("tablist")).toHaveCount(0);
  await search.fill("client/src/features/orders/ui");
  await tree.getByRole("button", { name: "Inspect client/src/features/orders/ui", exact: true }).click();
  await expect(inspector.getByRole("tab", { name: "Decisions", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  await tree.getByRole("button", { name: "Inspect client/src/features/orders/ui", exact: true }).click();
  await expect(inspector.getByRole("tab", { name: "Decisions", exact: true })).toHaveAttribute("aria-selected", "true");
  await inspector.getByRole("tab", { name: "Overview", exact: true }).click();
  await search.fill("client/src/features/orders/domain");
  await tree.getByRole("button", { name: "Inspect client/src/features/orders/domain", exact: true }).click();
  await expect(inspector.getByRole("tab", { name: "Overview", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("shows directories before files at every displayed level in both workspace views", async ({ page }) => {
  await page.goto("/structure.html");
  for (const view of ["Seed output", "Architecture contract"]) {
    await page.getByRole("button", { name: view, exact: true }).click();
    await page.getByRole("button", { name: "Expand all", exact: true }).click();
    const order = await page.locator(`[data-file-row]:not([aria-hidden="true"])`).evaluateAll((rows) => {
      const groups = new Map<string, Array<{ path: string; directory: boolean }>>();
      for (const row of rows) {
        const path = row.querySelector(`[data-testid='file-select']`)!.getAttribute("aria-label")!.slice("Inspect ".length);
        const parent = path.split("/").slice(0, -1).join("/");
        const siblings = groups.get(parent) ?? [];
        siblings.push({ path, directory: Boolean(row.querySelector("[data-folder-indicator]")) });
        groups.set(parent, siblings);
      }
      return { mixedGroups: [...groups].filter(([, entries]) => entries.some((entry) => entry.directory) && entries.some((entry) => !entry.directory)).length,
        violations: [...groups].flatMap(([, entries]) => entries.filter((entry, index) => entry.directory && entries.slice(0, index).some((previous) => !previous.directory)).map((entry) => entry.path)) };
    });
    expect(order.mixedGroups).toBeGreaterThan(1);
    expect(order.violations).toEqual([]);
  }
});
