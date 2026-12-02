/*
 * @scenario-id web-tree-expansion
 * @targets application:web
 * @scenario middle click opens a folder and its direct subfolders only
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect middle click opens a folder and its direct subfolders only
 */

import { expect, test } from "@playwright/test";

import { setSwitchState } from "./helpers.js";

test("middle click opens a folder and its direct subfolders only", async ({ page }) => {
  await page.goto("/structure.html");
  await page.getByRole("tab", { name: "State", exact: true }).click();
  await setSwitchState(page, "Feature application state", true);
  const tree = page.getByRole("main", { name: "Repository explorer" });
  const application = "client/src/features/orders/application";
  const inspect = (path: string) => tree.getByRole("button", { name: `Inspect ${path}`, exact: true });
  const expand = (path: string) => tree.getByRole("button", { name: `Expand ${path}`, exact: true });
  const collapse = (path: string) => tree.getByRole("button", { name: `Collapse ${path}`, exact: true });

  await inspect(application).click({ button: "middle" });
  await expect(collapse(application)).toBeVisible();
  await expect(collapse(`${application}/state`)).toBeVisible();
  await expect(expand(`${application}/state/store`)).toBeVisible();
  await expect(inspect(`${application}/state/store/store.ts`)).toHaveCount(0);
  await expect(expand("client/src/features/orders/ui")).toBeVisible();

  await inspect(application).click({ button: "middle" });
  await expect(collapse(application)).toBeVisible();
  await expect(expand(`${application}/state/store`)).toBeVisible();

  await collapse(application).click();
  await expand(application).click({ button: "middle" });
  await expect(collapse(`${application}/state`)).toBeVisible();
  await expect(expand(`${application}/state/store`)).toBeVisible();
});

test("opens only the active feature path and expands folders one level at a time", async ({ page }) => {
  await page.goto("/structure.html");
  const tree = page.getByRole("main", { name: "Repository explorer" });
  const inspect = (path: string) => tree.getByRole("button", { name: `Inspect ${path}`, exact: true });
  const expand = (path: string) => tree.getByRole("button", { name: `Expand ${path}`, exact: true });
  const collapse = (path: string) => tree.getByRole("button", { name: `Collapse ${path}`, exact: true });

  for (const path of ["client", "client/src", "client/src/features", "client/src/features/orders"]) {
    await expect(collapse(path)).toBeVisible();
  }
  await expect(expand(".repoatlas")).toBeVisible();
  await expect(inspect(".repoatlas/config.yaml")).toHaveCount(0);
  await expect(expand("client/tests")).toBeVisible();
  await expect(expand("client/src/features/orders/application")).toBeVisible();
  await expect(inspect("client/src/features/orders/application/state")).toHaveCount(0);

  await expand("client/src/app").click();
  await expect(expand("client/src/app/providers")).toBeVisible();
  await expect(expand("client/src/app/routes")).toBeVisible();
  await expect(inspect("client/src/app/main.ts")).toBeVisible();
  await expect(inspect("client/src/app/providers/dependencies.ts")).toHaveCount(0);
  await expect(inspect("client/src/app/routes/routes.ts")).toHaveCount(0);

  await expand("client/src/app/providers").click();
  await expect(inspect("client/src/app/providers/dependencies.ts")).toBeVisible();
  await expect(expand("client/src/app/routes")).toBeVisible();

  await tree.getByRole("button", { name: "Collapse all", exact: true }).click();
  await expect(inspect("client/src")).toHaveCount(0);
  await expand("client").click();
  await expect(expand("client/src")).toBeVisible();
  await expect(inspect("client/src/app")).toHaveCount(0);

  await tree.getByRole("button", { name: "Expand all", exact: true }).click();
  await expect(inspect("client/src/app/providers/dependencies.ts")).toBeVisible();
});

test("navigates visible paths and inspects a file from the keyboard", async ({ page }) => {
  await page.goto("/structure.html");
  const paths = page.getByRole("list", { name: "Repository paths" });
  const first = paths.getByRole("button", { name: "Inspect .repoatlas", exact: true });
  const next = paths.getByRole("button", { name: "Inspect client", exact: true });
  await next.focus();
  await next.press("ArrowUp");
  await expect(first).toBeFocused();
  await first.press("ArrowRight");
  await first.press("ArrowRight");
  const guide = paths.getByRole("button", { name: "Inspect .repoatlas/AGENTS.md", exact: true });
  await expect(guide).toBeFocused();
  await guide.press("Enter");
  await expect(guide).toHaveAttribute("aria-pressed", "true");
  await guide.press("ArrowLeft");
  await expect(first).toBeFocused();
  await first.press("ArrowLeft");
  await expect(guide).toHaveCount(0);
});
