/*
 * @scenario-id explorer-design
 * @targets application:explorer
 * @scenario Start, edit and switch between independent browser projects.
 * @flow Add feature → create project → add client, server and package → load example.
 * @expect Projects persist independently and exports follow the selected design.
 */
import { expect, test, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { readFile } from "node:fs/promises";

async function createProject(page: Page, name: string) {
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await page.getByLabel("Project name").fill(name);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByText("Choose how to begin")).toBeVisible();
}

test("edit the starter, create a client and add server and package workspaces", async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("monoatlas.structure.draft.v1")) {
      localStorage.setItem("monoatlas.structure.draft.v1", "another app's draft");
    }
  });
  await page.goto("/structure");
  await page.getByRole("button", { name: "Project", exact: true }).click();
  await page.getByLabel("New feature name").fill("billing");
  await page.getByRole("button", { name: "Add feature", exact: true }).click();
  await expect(page.locator('[data-tree-path="client/src/features/billing"]')).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-tree-path="client/src/features/billing"]')).toBeVisible();
  await page.getByRole("button", { name: "Backend", exact: true }).click();
  const backend = page.getByRole("complementary", { name: "Backend decisions" });
  await expect(backend).toContainText("Used by 2 features");
  await backend.getByRole("button", { name: "Configure HTTP transport" }).click();
  const transport = page.getByRole("complementary", { name: "HTTP transport settings" });
  await page.getByLabel("Active feature").selectOption("orders");
  await expect(transport).toContainText("billing");
  await expect(transport).toContainText("orders");
  await page.getByRole("switch", { name: "Backend integration" }).click();
  await expect(transport).toContainText("No active integrations");
  await createProject(page, "Store");
  for (const [kind, name, unit] of [["React client", "shop", "checkout"], ["Node server", "api", "sales"], ["Package", "core", ""]]) {
    await page.getByRole("button", { name: /Add application or package/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: kind }).check();
    await dialog.getByRole("textbox", { name: /^(Application|Package) name$/ }).fill(name);
    if (unit) await dialog.getByRole("textbox", { name: /First/ }).fill(unit);
    await dialog.getByRole("button", { name: /^Add (client|server|package)$/ }).click();
    await expect(page.getByLabel("Active owner")).toHaveValue((unit ? "apps/" : "packages/") + name);
  }
  await page.getByRole("button", { name: "Current project: Store" }).click();
  await page.getByRole("menuitem", { name: "Orders" }).click();
  await expect(page.locator('[data-tree-path="client/src/features/billing"]')).toBeVisible();
  await expect(page.getByLabel("Active owner")).toHaveValue("client");
  expect(await page.evaluate(() => localStorage.getItem("monoatlas.structure.draft.v1"))).toBe("another app's draft");
});

test("cancel replacement then download the complete POS/WMS example in another project", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Full system example", exact: true }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Active owner")).toHaveValue("client");
  await createProject(page, "Warehouse");
  await page.getByRole("button", { name: /POS\/WMS full-system example/ }).click();
  await page.getByRole("button", { name: "Preview seed" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download seed ZIP" }).click();
  const archive = unzipSync(await readFile(await (await download).path()));
  for (const path of ["apps/client/src/features/inventory/", "apps/client/src/features/checkout/", "apps/api/", "packages/contracts/", "packages/core/", ".monoatlas/config.yaml"]) {
    expect(Object.keys(archive)).toContain(path);
  }
});

test("return to seed settings from preview, then follow a decision into checks and the contract history", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/structure");
  await page.getByRole("button", { name: "Preview seed" }).click();
  await expect(page.getByRole("dialog")).toContainText("Showing 39 of 50 files");
  await page.getByRole("button", { name: "Seed settings" }).click();
  const workspaces = page.getByRole("list", { name: "Included workspaces" });
  await expect(workspaces).toContainText("39 files");
  await expect(workspaces).toContainText("11 files");
  await expect(page.getByRole("tab", { name: "Seed", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Seed target application")).toHaveValue("client");
  await page.getByLabel("Active owner").selectOption("client");
  await page.getByRole("switch", { name: "Backend integration" }).click();
  await page.getByRole("switch", { name: "Backend integration" }).click();
  await page.getByRole("button", { name: "Configure Backend integration" }).click();
  const backend = page.getByRole("complementary", { name: "Backend integration settings" });
  await expect(backend).toContainText("Connect a feature to a server");
  await backend.getByRole("button", { name: "Policy effects for API operations" }).click();
  const effects = page.getByRole("complementary", { name: "Policy effects" });
  await effects.getByRole("tab", { name: /Linked checks/ }).click();
  await expect(effects).toContainText("No linked checks");
  await page.getByRole("button", { name: "UI", exact: true }).click();
  await page.getByRole("button", { name: "Configure React UI" }).click();
  const panel = page.getByRole("complementary", { name: "React UI settings" });
  await panel.getByRole("button", { name: "Policy effects for Presentation hooks placement" }).click();
  await effects.getByRole("tab", { name: /Linked checks/ }).click();
  await effects.getByRole("button", { name: /^Read / }).first().click();
  const reader = page.getByRole("dialog");
  await expect(reader).toContainText("How to follow it");
  await reader.getByRole("button", { name: "Close", exact: true }).click();
  await effects.getByRole("button", { name: "Back to previous settings" }).click();
  await page.getByRole("button", { name: "Contract changes" }).click();
  await expect(page.getByRole("dialog")).toContainText("Backend integration");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1366);
});

test("show a server rule in the loaded full system and follow the link from the library", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Full system example", exact: true }).click();
  await page.getByRole("button", { name: "Replace design" }).click();
  await expect(page.getByLabel("Active owner")).toHaveValue("apps/client");
  await page.goto("/rules?rule=BOUNDARY-051");
  await page.getByRole("button", { name: /Locations in this project/ }).click();
  await page.getByRole("button", { name: "apps/api/src", exact: true }).click();
  await expect(page.getByLabel("Active owner")).toHaveValue("apps/api");
  await expect(page.getByLabel("Inspector", { exact: true })).toContainText("apps/api/src");
});

test("export a draft, restore it in a new project and delete the copy without touching the original", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Project", exact: true }).click();
  await page.getByLabel("New feature name").fill("payments");
  await page.getByRole("button", { name: "Add feature", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export design JSON" }).click();
  const buffer = await readFile(await (await download).path());
  await createProject(page, "Copy");
  await page.locator('input[type="file"]').setInputFiles({ name: "design.json", mimeType: "application/json", buffer });
  await page.getByRole("button", { name: "Project", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Application settings" }).getByRole("button", { name: "payments", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Current project: Copy" }).click();
  await page.getByRole("menuitem", { name: /Delete project/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete project" }).click();
  await expect(page.getByRole("button", { name: "Current project: Orders" })).toBeVisible();
  await page.getByRole("button", { name: "Project", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Application settings" }).getByRole("button", { name: "payments", exact: true })).toBeVisible();
});

test("creates an independent practice copy from Learn", async ({ page }) => {
  await page.goto("/structure?mode=learn");
  await page.getByRole("switch", { name: "Server cache" }).click();
  await createProject(page, "Practice");
  await page.getByRole("button", { name: /Practice with Orders/ }).click();
  await expect(page.getByRole("switch", { name: "Server cache" })).not.toBeChecked();
  await expect(page.getByRole("heading", { name: "Domain", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Current project: Practice" }).click();
  await page.getByRole("menuitem", { name: "Orders" }).click();
  await expect(page.getByRole("switch", { name: "Server cache" })).toBeChecked();
});

test("explains the HTTP prerequisite before saving client transport and retains a valid change", async ({ page }) => {
  await page.goto("/structure?mode=learn");
  await page.getByRole("button", { name: "Full system example", exact: true }).click();
  await page.getByRole("button", { name: "Replace design" }).click();
  const project = page.getByRole("button", { name: "Project", exact: true });
  const workspace = page.getByLabel("Active owner");
  const mode = page.getByRole("combobox", { name: "Connection mode" });
  const save = page.getByRole("button", { name: "Save transport" });
  await project.click();
  await expect(mode).toHaveValue("proxy");
  await mode.selectOption("cors");
  await expect(save).toBeDisabled();
  await expect(page.getByText(/In Runtime, configure HTTP and enable CORS/)).toBeVisible();

  await workspace.selectOption("apps/api");
  await page.getByRole("tab", { name: "Runtime" }).click();
  await page.getByRole("button", { name: "Configure HTTP", exact: true }).click();
  await page.getByRole("switch", { name: "Enable CORS" }).click();
  await page.getByRole("button", { name: "Save HTTP options" }).click();
  await expect(page.getByText("HTTP options saved.")).toBeVisible();
  await workspace.selectOption("apps/client");
  await project.click();
  await mode.selectOption("cors");
  await save.click();
  await expect(save).toBeDisabled();
  await page.reload();
  await project.click();
  await expect(mode).toHaveValue("cors");
});

test("suggest independent workspace names and create a server without typing", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Add application or package" }).click();
  const dialog = page.getByRole("dialog");
  const name = dialog.getByLabel("Application name");
  await name.fill("client");
  await expect(dialog.getByRole("alert")).toContainText("taken");
  await expect(dialog.getByRole("button", { name: "Add client" })).toBeDisabled();
  await dialog.getByRole("radio", { name: "Package" }).check();
  await dialog.getByLabel("What will it share?").selectOption("contracts");
  await expect(dialog).toContainText("request and response schemas");
  await dialog.getByRole("radio", { name: "React client" }).check();
  await expect(name).toHaveValue("client");
  await dialog.getByRole("radio", { name: "Node server" }).check();
  await expect(dialog).toContainText("apps/api/src/modules/orders/");
  await dialog.getByRole("button", { name: "Add server" }).click();
  await expect(page.getByLabel("Active owner")).toHaveValue("apps/api");
  await page.getByRole("button", { name: "Add application or package" }).click();
  await dialog.getByRole("radio", { name: "Node server" }).check();
  await expect(name).toHaveValue("api-2");
});
