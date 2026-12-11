/*
 * @scenario-id web-browser-projects
 * @targets application:web
 * @scenario Users manage multiple local repository designs independently.
 * @flow Create project → add workspace → switch projects → import → rename → reset → load POS/WMS → delete
 * @expect Reload restores the chosen project, and managing it preserves the other project’s draft.
 */
import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";
import { createRepositoryDesign } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { openRepositoryConfiguration, ownerArchitectureEntries, readRepositoryDesign, repositoryDesignExportLink } from "./helpers.js";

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
  const { document } = readRepositoryDesign(source);
  expect(Object.keys(document.config.workspaces)).toEqual(["register"]);
  expect(Object.keys(ownerArchitectureEntries(document.config.applications.register, "features"))).toEqual(["sales"]);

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
  const posWms = readRepositoryDesign(decodeURIComponent(example!.split(",")[1])).document.config;
  expect(Object.keys(ownerArchitectureEntries(posWms.applications.client, "features"))).toContain("checkout");
  expect(Object.keys(ownerArchitectureEntries(posWms.applications.api, "modules"))).toContain("inventory");
  expect(Object.keys(posWms.packages)).toContain("contracts");

  await page.getByRole("button", { name: "Seed output", exact: true }).click();
  await expect(page.getByRole("button", { name: "Seed output", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-tree-view="project"]')).toBeVisible();
  const tree = page.getByRole("main", { name: "Repository explorer" });
  const search = page.getByRole("textbox", { name: "Search structure", exact: true });
  const clientExamplePath = "apps/client/src/features/inventory/domain/examples/_reserve-stock.example.ts";
  await search.fill(clientExamplePath);
  await expect(search).toHaveValue(clientExamplePath);
  const clientExampleNode = tree.getByRole("button", { name: `Inspect ${clientExamplePath}`, exact: true });
  await expect(clientExampleNode.getByTestId("example-marker")).toContainText("Inventory reservation");

  const packageExamplePath = "packages/contracts/src/contracts/product.ts";
  await search.fill(packageExamplePath);
  await expect(search).toHaveValue(packageExamplePath);
  const packageExampleNode = tree.getByRole("button", { name: `Inspect ${packageExamplePath}`, exact: true });
  await expect(packageExampleNode.getByTestId("example-marker")).toHaveText("example");

  const contractBasePath = "packages/contracts/src/index.ts";
  await search.fill(contractBasePath);
  await expect(search).toHaveValue(contractBasePath);
  const contractBaseNode = tree.getByRole("button", { name: `Inspect ${contractBasePath}`, exact: true });
  await expect(contractBaseNode.getByLabel("Required base file", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Preview seed", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Start with this structure" });
  const files = preview.getByRole("radiogroup", { name: "Generated files" });
  await preview.getByLabel("Files in workspace").selectOption("apps/client");
  await preview.getByLabel("Filter generated files", { exact: true }).fill(clientExamplePath);
  await expect(files.getByLabel(clientExamplePath)).toBeChecked();
  await expect(files.locator('[data-content-kind="example"]')).toHaveText("example");
  await expect(preview.getByTestId("seed-content-preview")).toContainText("reserveStock");
  await preview.getByLabel("Files in workspace").selectOption("packages/contracts");
  await preview.getByLabel("Filter generated files", { exact: true }).fill(contractBasePath);
  await expect(files.getByLabel(contractBasePath)).toBeChecked();
  await expect(files.locator('[data-content-kind="base"]')).toHaveText("base");
  await expect(preview.getByTestId("seed-content-preview")).toContainText("product");
  await preview.getByLabel("Filter generated files", { exact: true }).fill(packageExamplePath);
  await expect(files.getByLabel(packageExamplePath)).toBeChecked();
  await expect(files.locator('[data-content-kind="example"]')).toHaveText("example");
  await expect(preview.getByTestId("seed-content-preview")).toContainText("interface Product");
  await preview.getByRole("button", { name: "Close seed preview" }).click();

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
  type LegacyScope = { decisions: Record<string, string | null> };
  type LegacyClient = LegacyScope & { features: { orders: LegacyScope } };
  const draft = JSON.parse(legacy) as { repository: { config: { applications: { client: { architecture: LegacyClient } } } } };
  const client = draft.repository.config.applications.client.architecture;
  client.features.orders.decisions["use-case-organization"] = "read-write";
  await page.goto("/structure");
  await page.evaluate((source) => localStorage.setItem("monoatlas.structure.draft.v1", source), JSON.stringify(draft));
  await page.reload();
  await expect(page.getByRole("button", { name: "Current project: Previous design" })).toBeVisible();
  await expect(page.getByText("Discard unreadable saved draft")).toHaveCount(0);
  const href = await repositoryDesignExportLink(page).getAttribute("href");
  // The legacy draft predates layout selection. Export makes both inactive choices explicit.
  for (const scope of [client, client.features.orders]) {
    expect(scope.decisions).not.toHaveProperty("ports-and-adapters-layout");
    scope.decisions["ports-and-adapters-layout"] = null;
  }
  expect(readRepositoryDesign(decodeURIComponent(href!.split(",")[1])).config).toEqual(draft.repository.config);
  await projectMenu(page, "Reset project…");
  await page.getByRole("button", { name: "Reset project", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Current project: Previous design" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose how to begin" })).toBeVisible();
});

test("previews an optional starter in a separate neutral generated project", async ({ page }) => {
  const design = createRepositoryDesign(repositoryModelConfig({
    apps: [{ id: "client", workspaceId: "client", root: "apps/client", units: ["orders"] }],
    servers: [], packages: [], unmanaged: [],
  }));
  await page.goto("/structure");
  await createProject(page, "Starter example", true);
  await page.getByLabel("Import design JSON", { exact: true }).setInputFiles({
    name: "starter-design.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(design)),
  });
  await page.getByRole("button", { name: "Seed output", exact: true }).click();
  await page.getByRole("button", { name: "Expand all", exact: true }).click();
  const tree = page.getByRole("main", { name: "Repository explorer" });
  const marker = tree.locator('[title="Optional neutral starter file"]').first();
  await expect(marker).toBeVisible();
  const starter = marker.locator("xpath=ancestor::button[@data-testid='file-select']");
  const path = (await starter.getAttribute("aria-label"))!.slice("Inspect ".length);
  await starter.click();
  await page.getByRole("button", { name: "Preview seed", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Start with this structure" });
  await preview.getByLabel("Filter generated files", { exact: true }).fill(path);
  await expect(preview.getByRole("radio", { name: path, exact: true })).toBeChecked();
  await expect(preview.locator('[data-content-kind="starter"]')).toBeVisible();
});
