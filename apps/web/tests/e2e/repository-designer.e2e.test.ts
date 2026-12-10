/*
 * @scenario-id web-repository-designer
 * @targets application:web
 * @scenario edits isolated React owners and exports one canonical repository seed
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect edits isolated React owners and exports one canonical repository seed
 */

import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";
import { authorRepositoryConfiguration, createRepositoryDesign, createRepositorySeedProject, readRepositoryDesign } from "@repoatlas/analyzer/architecture";
import type { Page } from "@playwright/test";
import type { RepositoryDesign } from "@repoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { closeRepositoryActions, openRepositoryActions, openRepositoryConfiguration, ownerArchitectureEntries, repositoryDesignExportLink } from "./helpers.js";

function decodeDataUrl(href: string | null): unknown {
  return JSON.parse(decodeURIComponent(href?.split(",").slice(1).join(",") ?? "null")) as unknown;
}

async function visibleDesignExport(page: Page): Promise<RepositoryDesign> {
  return decodeDataUrl(await page.getByRole("link", { name: "Export design JSON", exact: true }).getAttribute("href")) as RepositoryDesign;
}

async function importDesign(page: Page, design: RepositoryDesign): Promise<void> {
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({
    name: "repository-design.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
}

async function exportedDesign(page: Page): Promise<RepositoryDesign> {
  const href = await repositoryDesignExportLink(page).getAttribute("href");
  expect(href).toBeTruthy();
  await closeRepositoryActions(page);
  return decodeDataUrl(href) as RepositoryDesign;
}

async function expectDesignExportDisabled(page: Page): Promise<void> {
  const link = repositoryDesignExportLink(page);
  await expect(link).toHaveAttribute("aria-disabled", "true");
  await expect(link).not.toHaveAttribute("href", /.+/);
}

test("edits isolated React owners and exports one canonical repository seed", async ({ page }, testInfo) => {
  const config = repositoryModelConfig({ packages: [], unmanaged: [] });
  await page.goto("/structure");
  await expect(page.getByRole("region", { name: "Configuration scope", exact: true })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Configuration", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Configuration", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Structure", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Evidence and graphs", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Repository", exact: true })).toHaveCount(0);
  await expect(page.getByText("Repository designer", { exact: true })).toHaveCount(0);
  await expect(page.locator("summary").filter({ hasText: /^(Add owner|Owners and roles|Repository configuration)$/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Repository actions", exact: true })).toBeVisible();
  await expect(page.getByLabel("Import repository design", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("menuitem", { name: "Export repository design", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Export design JSON", exact: true })).toBeVisible();
  await importDesign(page, createRepositoryDesign(config));

  const addOwner = page.getByRole("button", { name: "Add application or package", exact: true });
  await addOwner.click();
  const addDialog = page.getByRole("dialog", { name: "Add application or package", exact: true });
  await expect(addDialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(addOwner).toBeFocused();
  await addOwner.press("Enter");
  await expect(addDialog).toBeVisible();
  await page.getByLabel("New owner ID", { exact: true }).fill("money");
  await page.getByRole("radio", { name: "Package", exact: true }).check();
  await page.getByLabel("Package responsibility", { exact: true }).selectOption("pure");
  await addDialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(addDialog).toHaveCount(0);
  await expect(page.getByLabel("Active owner", { exact: true })).toHaveValue("packages/money");

  await page.getByLabel("Active owner", { exact: true }).selectOption("apps/admin");
  const identity = page.getByLabel("Application identity", { exact: true });
  await identity.fill("");
  await identity.pressSequentially("backoffice");
  await expect(identity).toHaveValue("backoffice");
  await page.getByLabel("Application root", { exact: true }).fill("apps/backoffice");
  await page.getByRole("tab", { name: "Application", exact: true }).click();
  await page.getByRole("button", { name: "Configure Application", exact: true }).click();
  await page.getByRole("combobox", { name: "Use-case organization", exact: true }).click();
  await page.getByRole("radio", { name: "Read / write", exact: true }).click();

  await page.getByLabel("Active owner", { exact: true }).selectOption("apps/storefront");
  const design = await exportedDesign(page);
  const canonical = readRepositoryDesign(design);
  expect(canonical.applications.backoffice).toBeDefined();
  expect(canonical.applications.admin).toBeUndefined();
  expect(canonical.workspaces[canonical.applications.backoffice.workspaceId].root).toBe("apps/backoffice");
  expect(canonical.applications.backoffice.architecture).toMatchObject({ features: { orders: { decisions: { "use-case-organization": "read-write" } } } });
  expect(canonical.applications.storefront.architecture).not.toMatchObject({ features: { orders: { decisions: { "use-case-organization": "read-write" } } } });
  const configuration = await openRepositoryConfiguration(page);
  const editorConfig = JSON.parse(await configuration.inputValue()) as typeof canonical;
  expect(editorConfig).toEqual(authorRepositoryConfiguration(canonical));
  expect(canonical.packages.money.contract).toMatchObject({ kind: "pure" });
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await page.getByRole("button", { name: "Preview seed", exact: true }).click();
  const project = createRepositorySeedProject(design);
  await expect(page.getByTestId("repository-seed-fingerprint")).toHaveText(project.fingerprint);
  const previewHref = await page.getByRole("link", { name: "Export seed preview", exact: true }).getAttribute("href");
  expect(decodeDataUrl(previewHref)).toEqual(project);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download design JSON", exact: true }).click();
  const download = await downloadPromise;
  const filename = testInfo.outputPath("repository-design.json");
  await download.saveAs(filename);
  expect(JSON.parse(await readFile(filename, "utf8"))).toEqual(design);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("structure-unified.png"), fullPage: true });
});

test("keeps imported report evidence across Structure edits and shows the repository path inspector", async ({ page }, testInfo) => {
  const config = repositoryModelConfig({ packages: [], unmanaged: [] });
  await page.goto("/structure");
  await importDesign(page, createRepositoryDesign(config));
  const design = await exportedDesign(page);
  const report = { apiVersion: "repoatlas.analysis/v2", status: "error", ok: false,
    configuration: { fingerprint: design.fingerprint }, freshness: { status: "current", fingerprint: "captured-input" },
    diagnostics: [{ ruleId: "BOUNDARY-007", severity: "error", message: "Use the declared public entry.", location: { file: "apps/storefront/src/main.ts", line: 4 }, repair: "Import from the public entry." }],
    errors: [{ stage: "typescript", message: "Build the declared package before checking this consumer." }],
    unknown: [{ path: "apps/storefront/src/main.ts", reason: "Computed import cannot be resolved." }],
    execution: { records: [{ owner: { kind: "application", applicationId: "storefront", workspaceId: "storefront" }, status: "disabled" }] },
    graph: { nodes: [], edges: [], unknown: [], errors: [] } };
  const raw = JSON.stringify(report, null, 4);
  await page.getByRole("button", { name: "Analysis report", exact: true }).click();
  const reportDialog = page.getByRole("dialog", { name: "Analysis report", exact: true });
  await page.getByLabel("Choose report JSON", { exact: true }).setInputFiles({ name: "report.json", mimeType: "application/json", buffer: Buffer.from(raw) });
  await expect(page.getByText(/Configuration: current.*workspace freshness: unknown/)).toBeVisible();
  const problems = page.getByRole("region", { name: "Analysis errors and unknown evidence", exact: true });
  await expect(problems).toContainText("Build the declared package before checking this consumer.");
  await expect(problems).toContainText("Computed import cannot be resolved.");
  await page.getByRole("button", { name: "Close analysis report", exact: true }).click();
  await expect(reportDialog).toHaveCount(0);

  await page.getByRole("button", { name: "Inspect .repoatlas", exact: true }).click();
  const pathInput = page.getByRole("textbox", { name: "Repository inspection path", exact: true });
  await page.getByText("Full inspection model", { exact: true }).click();
  await expect(pathInput).toBeVisible();
  const inspection = page.getByTestId("repository-model-inspection");
  await expect.poll(async () => JSON.parse(await inspection.textContent() ?? "null") as { analysis: { status: string } }).toMatchObject({ analysis: { status: "not-run" } });

  await page.getByLabel("Active owner", { exact: true }).selectOption("apps/storefront");
  await page.getByLabel("Application root", { exact: true }).fill("apps/storefront-ui");
  const changed = await exportedDesign(page);
  expect(changed.config.workspaces.storefront.root).toBe("apps/storefront-ui");
  await page.getByRole("button", { name: "Analysis report", exact: true }).click();
  await expect(page.getByText(/Configuration: stale.*workspace freshness: stale/)).toBeVisible();
  await expect(reportDialog.getByRole("button", { name: "Import report JSON", exact: true })).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export original report JSON", exact: true }).click();
  const download = await downloadPromise;
  const filename = testInfo.outputPath("report.json");
  await download.saveAs(filename);
  expect(await readFile(filename, "utf8")).toBe(raw);
});

test("filters a large owner tree and preserves the last valid document through invalid drafts and imports", async ({ page }) => {
  const config = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: Array.from({ length: 80 }, (_, index) => `unit-${index}`).sort() }], packages: [], unmanaged: [] });
  const design = createRepositoryDesign(config);
  await page.goto("/structure");
  await importDesign(page, design);
  await openRepositoryActions(page);
  await page.getByRole("menuitem", { name: "Browse repository…", exact: true }).click();
  const browseDialog = page.getByRole("dialog", { name: "Browse repository", exact: true });
  await expect(page.getByText(/Showing 200 of/)).toBeVisible();
  await page.getByLabel("Search owners and roles", { exact: true }).fill("unit-79/presentation");
  const navigation = browseDialog.getByRole("navigation", { name: "Repository owners and roles", exact: true });
  await expect(navigation.getByRole("button")).toHaveCount(1);
  await navigation.getByRole("button").click();
  await expect(browseDialog).toHaveCount(0);
  await expect(page.getByLabel("Active owner", { exact: true })).toHaveValue("services/api");

  const pathInput = page.getByRole("textbox", { name: "Repository inspection path", exact: true });
  await page.getByText("Full inspection model", { exact: true }).click();
  await expect(pathInput).toHaveValue("services/api/src/modules/unit-79/presentation");
  const inspection = page.getByTestId("repository-model-inspection");
  await expect.poll(async () => JSON.parse(await inspection.textContent() ?? "null") as { profile: { id: string }; role: string }).toMatchObject({ profile: { id: "node-server" }, role: "presentation" });

  const configuration = await openRepositoryConfiguration(page);
  const lastValidText = await configuration.inputValue();
  await configuration.fill("{");
  await expect(page.getByText(/Design needs attention:/)).toBeVisible();
  await expect(browseDialog).toHaveCount(0);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("button", { name: "Preview seed", exact: true })).toBeDisabled();
  await expectDesignExportDisabled(page);

  const reopenedConfiguration = await openRepositoryConfiguration(page);
  await reopenedConfiguration.fill(lastValidText);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const goodDesign = await exportedDesign(page);
  expect(readRepositoryDesign(goodDesign)).toEqual(config);
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ ...design, catalogVersion: 999 })) });
  await expect(page.getByText(/Import rejected/)).toBeVisible();
  expect(readRepositoryDesign(await exportedDesign(page))).toEqual(config);
});

test("keeps a valid repository design reviewable when its declared owners are unsupported by the seed renderer", async ({ page }) => {
  const config = repositoryModelConfig({ apps: [{ id: "client", workspaceId: "client", root: "apps/client", units: ["orders"] }], servers: [], packages: [], unmanaged: [{ id: "misc", workspaceId: "misc", root: "misc", reason: "Outside managed architecture." }] });
  await page.goto("/structure");
  await importDesign(page, createRepositoryDesign(config));
  await expect(page.getByText(/Repository seed does not support unmanaged\.misc/)).toBeVisible();
  const design = await exportedDesign(page);
  expect(readRepositoryDesign(design)).toEqual(config);
  await expect(page.getByRole("button", { name: "Preview seed", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Analysis report", exact: true })).toBeEnabled();
  await page.getByText("Full inspection model", { exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Repository inspection path", exact: true })).toBeVisible();
});

test("restores owner edits and an invalid raw editor draft after reload", async ({ page }) => {
  const config = repositoryModelConfig({ packages: [{ id: "shared", workspaceId: "shared", root: "packages/shared", name: "@repo/shared", capabilities: ["browser"] }] });
  await page.goto("/structure");
  await importDesign(page, createRepositoryDesign(config));

  await page.getByLabel("Active owner", { exact: true }).selectOption("apps/storefront");
  await page.getByLabel("Application root", { exact: true }).fill("apps/storefront-ui");
  await page.getByLabel("Active owner", { exact: true }).selectOption("packages/shared");
  await expect(page.getByRole("status", { name: "Saved in this browser", exact: true })).toBeVisible();
  const valid = await visibleDesignExport(page);
  expect(readRepositoryDesign(valid).workspaces.storefront.root).toBe("apps/storefront-ui");
  expect(readRepositoryDesign(valid).packages.shared).toBeDefined();

  const editor = await openRepositoryConfiguration(page);
  await editor.fill("{ invalid");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.waitForTimeout(250);
  await page.reload();

  await expect(page.getByLabel("Active owner", { exact: true })).toHaveValue("packages/shared");
  await expect(page.getByText(/Design needs attention:/)).toBeVisible();
  const restoredEditor = await openRepositoryConfiguration(page);
  await expect(restoredEditor).toHaveValue("{ invalid");
});

test("recovers a cross-tab workspace conflict with the other tab's complete draft", async ({ page, context }) => {
  const config = repositoryModelConfig({ packages: [{ id: "shared", workspaceId: "shared", root: "packages/shared", name: "@repo/shared", capabilities: ["browser"] }] });
  await page.goto("/structure");
  await importDesign(page, createRepositoryDesign(config));
  await expect(page.getByRole("status", { name: "Saved in this browser", exact: true })).toBeVisible();
  const secondTab = await context.newPage();
  await secondTab.goto("/structure");
  await expect(secondTab.getByRole("status", { name: "Saved in this browser", exact: true })).toBeVisible();

  await page.getByLabel("Active owner", { exact: true }).selectOption("apps/storefront");
  await page.getByLabel("Application root", { exact: true }).fill("apps/storefront-v2");
  await expect(page.getByRole("status", { name: "Saved in this browser", exact: true })).toBeVisible();
  await expect(secondTab.getByText("This design changed in another tab.", { exact: true })).toBeVisible();
  await secondTab.getByRole("button", { name: "Use the other tab’s draft", exact: true }).click();
  await secondTab.getByLabel("Active owner", { exact: true }).selectOption("packages/shared");
  const recovered = readRepositoryDesign(await visibleDesignExport(secondTab));
  expect(recovered.workspaces.storefront.root).toBe("apps/storefront-v2");
  expect(recovered.packages.shared).toBeDefined();
  await secondTab.close();
});

test("keeps the workspace usable and offers a backup when browser storage is inaccessible", async ({ page, context }) => {
  await context.addInitScript(() => {
    Storage.prototype.getItem = () => { throw new DOMException("Storage access denied", "SecurityError"); };
    Storage.prototype.setItem = () => { throw new DOMException("Storage access denied", "SecurityError"); };
  });
  await page.goto("/structure");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await page.getByRole("textbox", { name: "Project name", exact: true }).fill("Temporary design");
  await page.getByRole("button", { name: "Create project", exact: true }).click();
  await page.getByRole("button", { name: /Add application or package/ }).click();
  await expect(page.getByRole("dialog", { name: "Choose your first workspace" })).toBeVisible();
  await page.getByLabel("New owner ID").fill("store");
  await page.getByLabel("First feature").fill("catalog");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText(/could not be saved in this browser|storage is unavailable/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Download workspace backup", exact: true })).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download workspace backup", exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("repoatlas-workspace-draft.json");
});

test("reveals the selected workspace and keeps neighbouring owners available", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Repository actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Load POS/WMS full-system example" }).click();
  await page.getByRole("button", { name: "Replace design", exact: true }).click();
  const selector = page.getByLabel("Active owner", { exact: true });
  await selector.selectOption("apps/api");
  const path = (value: string) => page.getByRole("button", { name: `Inspect ${value}`, exact: true });
  await expect(path("apps/api")).toHaveAttribute("aria-pressed", "true");
  await expect(path("apps/api")).toContainText("Node server");
  await expect(path("apps/client")).toContainText("React client");
  await expect(path("packages/core")).toContainText("Package");
  await expect(path("apps/client").locator("..")).toHaveAttribute("data-outside-owner", "true");
  await page.getByText("Workspace location", { exact: true }).click();
  await expect(page.getByLabel("Workspace root", { exact: true })).toHaveValue("apps/api");
  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  await page.getByRole("button", { name: "Expand all", exact: true }).click();
  await path("apps/api/src/modules/inventory").click();
  await page.getByText("Full inspection model", { exact: true }).click();
  await expect(page.getByLabel("Repository inspection path", { exact: true })).toHaveValue("apps/api/src/modules/inventory");
  await selector.selectOption("packages/core");
  await expect(path("packages/core")).toHaveAttribute("aria-pressed", "true");
  await page.getByText("Workspace location", { exact: true }).click();
  await expect(page.getByLabel("Workspace root", { exact: true })).toHaveValue("packages/core");
});

test("creates a server and changes a package distribution through the owner panels", async ({ page }) => {
  await page.goto("/structure");
  const sidebar = page.getByRole("complementary", { name: "Configuration", exact: true });
  await expect(sidebar.getByText("Application contract", { exact: true })).toHaveCount(0);
  const owner = page.getByLabel("Active owner", { exact: true });
  const create = page.getByRole("button", { name: "Add application or package", exact: true });
  const dialog = page.getByRole("dialog", { name: "Add application or package" });
  await create.click();
  await dialog.getByRole("radio", { name: "Node server", exact: true }).check();
  await dialog.getByLabel("New owner ID").fill("billing");
  await dialog.getByLabel("First module (optional)").fill("orders");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(owner).toHaveValue("apps/billing");
  await expect(sidebar.getByText("Advanced settings", { exact: true })).toHaveCount(0);
  await expect(sidebar.getByRole("textbox", { name: "Repository configuration", exact: true })).toHaveCount(0);
  const modules = page.getByRole("region", { name: "Modules", exact: true });
  await modules.getByRole("button", { name: "orders", exact: true }).click();
  await expect(page.getByRole("button", { name: "Inspect apps/billing/src/modules/orders", exact: true })).toHaveAttribute("aria-pressed", "true");
  const { config } = await visibleDesignExport(page);
  const rules = { "TYPECHECK-001": { enabled: true, severity: "warning", options: {}, exceptions: [] } };
  const editor = await openRepositoryConfiguration(page);
  await editor.fill(JSON.stringify({ ...config, applications: { ...config.applications, billing: { ...config.applications.billing, rules } } }));
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await modules.getByRole("switch", { name: "Ports and adapters" }).uncheck();
  expect(ownerArchitectureEntries((await visibleDesignExport(page)).config.applications.billing, "modules")).toMatchObject({ orders: { extensions: { "ports-and-adapters": false } } });
  await expect(page.getByRole("button", { name: "Preview seed", exact: true })).toBeEnabled();
  await modules.getByRole("switch", { name: "Ports and adapters" }).check();

  await create.click();
  await dialog.getByRole("radio", { name: "Package", exact: true }).check();
  await dialog.getByLabel("Package responsibility").selectOption("contracts");
  await expect(dialog).toContainText("Share request and response schemas");
  await dialog.getByLabel("New owner ID").fill("api-types");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(owner).toHaveValue("packages/api-types");
  await expect(sidebar.getByRole("textbox", { name: "Repository configuration", exact: true })).toHaveCount(0);
  await sidebar.getByRole("tab", { name: "Project", exact: true }).click();
  await sidebar.getByRole("button", { name: "Configure Package contract", exact: true }).click();
  const packageDetails = page.getByRole("complementary", { name: "Package contract settings", exact: true });
  await packageDetails.getByLabel("Distribution", { exact: true }).selectOption("source");
  await packageDetails.getByRole("button", { name: "Save package", exact: true }).click();
  const design = await visibleDesignExport(page);
  expect(design.config.applications.billing.rules).toEqual(rules);
  expect(design.config.packages["api-types"].architecture.decisions.contract).toMatchObject({ kind: "contracts", distribution: "source" });
  const manifest = createRepositorySeedProject(design).entries.find((entry) => entry.path === "packages/api-types/package.json");
  expect(JSON.parse(manifest?.content ?? "null") as unknown).toMatchObject({ private: true, exports: { ".": { import: "./src/index.ts" } } });
});
