/*
 * @scenario-id web-canonical-routes
 * @targets application:web
 * @scenario legacy page URLs resolve to canonical routes, and canonical routes survive reload and browser history
 * @flow Legacy URL with query → canonical entry route → cross-page navigation → browser back → reload/direct entry
 * @expect Page selection and query parameters are preserved by route migration.
 */

import { expect, test, type Page } from "@playwright/test";

async function expectRoute(page: Page, pathname: string, query: Record<string, string>): Promise<void> {
  await expect.poll(() => {
    const url = new URL(page.url());
    return url.pathname === pathname && Object.entries(query).every(([key, value]) => url.searchParams.get(key) === value);
  }).toBe(true);
}

test("redirects legacy page URLs to canonical routes and preserves direct entry, reload, and back navigation", async ({ page }) => {
  await page.goto("/structure.html?source=legacy&view=project");
  await expectRoute(page, "/structure", { source: "legacy", view: "project" });
  await expect(page.getByRole("main", { name: "Repository explorer" })).toBeVisible();

  await page.reload();
  await expectRoute(page, "/structure", { source: "legacy", view: "project" });

  await page.getByRole("link", { name: "Rules", exact: true }).click();
  await expectRoute(page, "/rules", {});

  await page.goBack();
  await expectRoute(page, "/structure", { source: "legacy", view: "project" });

  await page.goto("/index.html?rule=API-001&q=");
  await expectRoute(page, "/rules", { rule: "API-001", q: "" });
  await expect(page.getByRole("searchbox", { name: "Search rules" })).toHaveValue("");
  await expect(page.getByRole("button", { name: /API-001/ })).toHaveAttribute("aria-pressed", "true");

  await page.goto("/operations.html?command=context&arg.path=src/app.ts");
  await expectRoute(page, "/operations", { command: "context", "arg.path": "src/app.ts" });
  await expect(page.getByRole("main", { name: "Repository operations" })).toBeVisible();
  await expect(page.getByText("npm exec --no -- repoatlas context src/app.ts", { exact: true })).toBeVisible();
  await page.reload();
  await expectRoute(page, "/operations", { command: "context", "arg.path": "src/app.ts" });
  await expect(page.getByText("npm exec --no -- repoatlas context src/app.ts", { exact: true })).toBeVisible();
});
