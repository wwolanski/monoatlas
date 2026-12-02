/*
 * @scenario-id web-browser-projects
 * @targets application:web
 * @scenario Users manage multiple local repository designs independently.
 * @flow Create project → add workspace → switch projects → import → rename → reset → load POS/WMS → delete
 * @expect Reload restores the chosen project, and managing it preserves the other project’s draft.
 */
import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import { openRepositoryConfiguration, readRepositoryDesign, repositoryDesignExportLink } from "./helpers.js";

test.use({ storageState: { cookies: [], origins: [] } });

async function projectMenu(page: Page, action: string): Promise<void> {
  await page.getByRole("button", { name: /^Current project:/ }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}

async function createProject(page: Page, name: string, first = false): Promise<void> {
  if (first) await page.getByRole("button", { name: "New project" }).click();
  else await projectMenu(page, "New project");
  await page.getByRole("textbox", { name: "Project name" }).fill(name);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Choose how to begin" })).toBeVisible();
}

test("creates, edits, renames, resets and removes isolated browser projects", async ({ page }) => {
  await page.goto("/structure");
  await createProject(page, "Store design", true);
  await page.getByRole("button", { name: /Add application or package/ }).click();
  await page.getByLabel("New owner ID").fill("register");
  await page.getByLabel("First feature").fill("sales");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const href = await repositoryDesignExportLink(page).getAttribute("href");
  const source = decodeURIComponent(href!.split(",")[1]);
  const { config } = readRepositoryDesign(source);
  expect(Object.keys(config.workspaces)).toEqual(["register"]);
  expect(config.applications.register.units).toEqual(["sales"]);

  const editor = await openRepositoryConfiguration(page);
  await editor.fill("{ unfinished");
  await page.getByRole("button", { name: "Done" }).click();
  await createProject(page, "Warehouse design");
  await page.reload();
  await expect(page.getByRole("button", { name: "Current project: Warehouse design" })).toBeVisible();
  await page.getByLabel("Import design JSON", { exact: true }).setInputFiles({
    name: "broken.json", mimeType: "application/json", buffer: Buffer.from("{"),
  });
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Import design JSON", { exact: true }).setInputFiles({
    name: "store.json", mimeType: "application/json", buffer: Buffer.from(source),
  });
  await expect(repositoryDesignExportLink(page)).toHaveAttribute("href", /data:application/);
  await projectMenu(page, "Rename project");
  await page.getByLabel("Project name").fill("Warehouse");
  await page.getByRole("button", { name: "Save name" }).click();
  await projectMenu(page, "Store design");
  await expect(await openRepositoryConfiguration(page)).toHaveValue("{ unfinished");
  await page.getByRole("button", { name: "Done" }).click();
  await projectMenu(page, "Warehouse");
  await expect(repositoryDesignExportLink(page)).toHaveAttribute("href", /data:application/);
  await projectMenu(page, "Reset project…");
  await page.getByRole("button", { name: "Reset project", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Choose how to begin" })).toBeVisible();
  await page.getByRole("button", { name: /POS\/WMS full-system example/ }).click();
  const example = await repositoryDesignExportLink(page).getAttribute("href");
  const posWms = readRepositoryDesign(decodeURIComponent(example!.split(",")[1])).config;
  expect(posWms.applications.client.units).toContain("checkout");
  expect(posWms.applications.api.units).toContain("inventory");
  expect(Object.keys(posWms.packages)).toContain("contracts");
  await page.reload();
  await expect(repositoryDesignExportLink(page)).toHaveAttribute("href", example!);
  await projectMenu(page, "Delete project");
  await page.getByRole("button", { name: "Cancel" }).click();
  await projectMenu(page, "Delete project");
  await page.getByRole("button", { name: "Delete project", exact: true }).click();
  await expect(page.getByRole("button", { name: "Current project: Store design" })).toBeVisible();
  await projectMenu(page, "Delete project");
  await page.getByRole("button", { name: "Delete project", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "New project" })).toBeVisible();
});

test("keeps other tabs on their project and observes renames and deletion", async ({ page, context }) => {
  await page.goto("/structure");
  await createProject(page, "Retail", true);
  const other = await context.newPage();
  await other.goto("/structure");
  await expect(other.getByRole("button", { name: "Current project: Retail" })).toBeVisible();

  await createProject(page, "Stockroom");
  await expect(other.getByRole("button", { name: "Current project: Retail" })).toBeVisible();
  await projectMenu(other, "Rename project");
  await other.getByLabel("Project name").fill("Retail pilot");
  await other.getByRole("button", { name: "Save name" }).click();
  await projectMenu(page, "Retail pilot");
  await projectMenu(other, "Delete project");
  await other.getByRole("button", { name: "Delete project", exact: true }).click();
  await expect(page.getByRole("button", { name: "Current project: Stockroom" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Current project: Stockroom" })).toBeVisible();
});

test("opens an existing single-design draft and keeps its project after a reset", async ({ page }) => {
  const legacy = await readFile(new URL("./fixtures/legacy-workspace-draft.json", import.meta.url), "utf8");
  await page.goto("/structure");
  await page.evaluate((source) => localStorage.setItem("repoatlas.structure.draft.v1", source), legacy);
  await page.reload();
  await expect(page.getByRole("button", { name: "Current project: Previous design" })).toBeVisible();
  const href = await repositoryDesignExportLink(page).getAttribute("href");
  const saved = JSON.parse(legacy) as { repository: { config: unknown } };
  expect(readRepositoryDesign(decodeURIComponent(href!.split(",")[1])).config).toEqual(saved.repository.config);
  await projectMenu(page, "Reset project…");
  await page.getByRole("button", { name: "Reset project", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Current project: Previous design" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose how to begin" })).toBeVisible();
});
