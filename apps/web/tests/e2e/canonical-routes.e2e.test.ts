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

test("centers the loading indicator before workspace scripts arrive", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [path, name] of [["/structure", "Structure"], ["/rules", "Rules"], ["/operations", "Operations"]]) {
    let releaseScripts!: () => void;
    const scripts = new Promise<void>((resolve) => { releaseScripts = resolve; });
    await page.route("**/*", async (route) => {
      if (route.request().resourceType() === "script") await scripts;
      await route.continue();
    });
    try {
      await page.goto(path, { waitUntil: "commit" });
      const indicator = page.getByRole("status").getByText(`Loading ${name}…`, { exact: true });
      await expect(indicator).toBeVisible();
      const bounds = await indicator.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const spinner = getComputedStyle(element, "::before");
        return { centerX: rect.x + rect.width / 2 - innerWidth / 2, centerY: rect.y + rect.height / 2 - innerHeight / 2,
          spinnerWidth: spinner.width, animation: spinner.animationName };
      });
      expect(Math.abs(bounds.centerX)).toBeLessThan(1);
      expect(Math.abs(bounds.centerY)).toBeLessThan(1);
      expect(bounds.spinnerWidth).toBe("32px");
      expect(bounds.animation).toBe("none");
    } finally {
      releaseScripts();
      await page.unrouteAll({ behavior: "wait" });
    }
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  }
});
