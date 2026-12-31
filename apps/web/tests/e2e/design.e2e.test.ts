/*
 * @scenario-id explorer-design
 * @targets application:web
 * @scenario Start, edit and switch between independent browser projects.
 * @flow Add feature → create project → add client, server and package → load example.
 * @expect Projects persist independently and exports follow the selected design.
 */
import { expect, test, type Page } from "./test-fixtures.ts";
import { strFromU8, unzipSync } from "fflate";
import { readFile } from "node:fs/promises";

async function createProject(page: Page, name: string) {
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await page.getByLabel("Project name").fill(name);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByText("Choose how to begin")).toBeVisible();
}

async function loadFullSystem(page: Page) {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Full system example", exact: true }).click();
  await page.getByRole("button", { name: "Replace design" }).click();
  await expect(page.getByLabel("Active owner")).toHaveValue("apps/client");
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
  const owner = page.getByLabel("Active owner");
  const openPackage = async (id: string, layout: string) => {
    await owner.selectOption("packages/" + id);
    await page.getByRole("button", { name: "Configure Package contract" }).click();
    await expect(page.getByLabel("Package architecture layout")).toHaveValue(layout);
  };
  await openPackage("contracts", "flat");
  await page.keyboard.press("Escape");
  await openPackage("core", "layered");
  await page.keyboard.press("Escape");
  await openPackage("warehouse", "feature-layered");
  await expect(page.getByLabel("Ports and adapters for stock")).toHaveValue("directional");
  await expect(page.getByLabel("Ports and adapters for movements")).toHaveValue("off");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Preview seed" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download seed ZIP" }).click();
  const archive = unzipSync(await readFile(await (await download).path()));
  for (const path of ["apps/client/src/features/inventory/", "apps/client/src/features/checkout/", "apps/api/", "packages/contracts/", "packages/core/src/domain/money/line-total.ts",
    "packages/warehouse/src/features/stock/application/ports/out/stock-store-port.ts",
    "packages/warehouse/src/features/stock/infrastructure/adapters/out/memory-stock-adapter.ts",
    "packages/warehouse/src/features/movements/index.ts", ".monoatlas/config.yaml"]) {
    expect(Object.keys(archive)).toContain(path);
  }
  expect(strFromU8(archive["packages/warehouse/src/features/stock/application/stock-ledger.ts"])).toContain("../../movements/index.js");
});

test("return to seed settings from preview, then follow a decision into checks and the contract history", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Preview seed" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download seed ZIP" }).click();
  const archive = unzipSync(await readFile(await (await download).path()));
  const files = Object.keys(archive).filter((file) => !file.endsWith("/"));
  const clientCount = files.filter((file) => file.startsWith("client/")).length;
  expect(clientCount).toBeGreaterThan(0);
  expect(strFromU8(archive[".monoatlas/config.yaml"])).toContain("applications: !include config/applications.yaml");
  for (const group of ["applications", "packages", "workspaces", "tooling", "testing"]) {
    expect(files).toContain(`.monoatlas/config/${group}.yaml`);
  }
  expect(files).toContain(".monoatlas/config/applications/client.yaml");
  await expect(page.getByRole("dialog")).toContainText(`Showing ${clientCount} of ${files.length} files`);
  await page.getByRole("button", { name: "Seed settings" }).click();
  const workspaces = page.getByRole("list", { name: "Included workspaces" });
  await expect(workspaces).toContainText(`${clientCount} files`);
  await expect(workspaces).toContainText(`${files.length - clientCount} files`);
  await expect(page.getByRole("button", { name: "Seed", exact: true })).toHaveAttribute("aria-expanded", "true");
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
});

test("show a server rule in the loaded full system and follow the link from the library", async ({ page }) => {
  await loadFullSystem(page);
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

test("creates an independent practice copy from Structure", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("switch", { name: "Server cache" }).click();
  await createProject(page, "Practice");
  await page.getByRole("button", { name: /Practice with Orders/ }).click();
  await expect(page.getByRole("switch", { name: "Server cache" })).not.toBeChecked();
  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  await page.getByRole("button", { name: "Inspect client/src/features/orders/domain", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Domain", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Current project: Practice" }).click();
  await page.getByRole("menuitem", { name: "Orders" }).click();
  await expect(page.getByRole("switch", { name: "Server cache" })).toBeChecked();
});

test("explains the HTTP prerequisite before saving client transport and retains a valid change", async ({ page }) => {
  await loadFullSystem(page);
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
  await expect(page.getByRole("heading", { name: /^Runtime/ })).toBeVisible();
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

test("guide a server from its module to HTTP, schedule and queue settings", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Add application or package" }).click();
  await page.getByRole("radio", { name: "Node server" }).check();
  await page.getByRole("button", { name: "Add server" }).click();
  const panel = page.getByTestId("configuration-shell");
  await expect(panel.getByText("Request logging")).toHaveCount(0);
  await panel.getByRole("button", { name: "orders" }).click();
  await expect(page.getByRole("region", { name: "Plain language guide" })).toContainText("Owns one business area");
  await expect(page.getByRole("complementary", { name: "orders" })).toContainText("Module decisions");
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("button", { name: "orders" })).toBeFocused();
  await panel.getByRole("button", { name: "Add module" }).click();
  await panel.getByLabel("New module name").fill("orders");
  await expect(panel.getByRole("alert")).toContainText("unique");
  await panel.getByLabel("New module name").fill("inventory");
  await panel.getByRole("button", { name: "Add", exact: true }).click();
  await expect(panel.getByRole("button", { name: "inventory" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Runtime/ })).toBeVisible();
  await panel.getByRole("button", { name: "Configure HTTP" }).click();
  await page.getByRole("button", { name: "Enable HTTP" }).click();
  await page.getByRole("checkbox", { name: "HTTP module orders" }).click();
  const logging = page.getByRole("region", { name: "Request logging policy" });
  await expect(logging.getByRole("textbox")).toHaveCount(0);
  await logging.getByRole("switch").click();
  await expect(logging.getByRole("checkbox", { name: "Hide Cookies" })).toBeChecked();
  await expect(panel).toContainText("1 module · Logging on");
  await page.getByRole("button", { name: /Review changes/ }).click();
  const loggingReview = page.getByRole("dialog", { name: "Review changes" });
  await expect(loggingReview).toContainText("Request logging");
  await expect(loggingReview).toContainText("req.headers.cookie");
  await page.keyboard.press("Escape");
  await panel.getByRole("switch", { name: "HTTP (Fastify)" }).click();
  await expect(panel.getByRole("alert")).toContainText("Request logging");
  await logging.getByRole("switch").click();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await logging.getByRole("switch").click();
  await expect(logging.getByRole("checkbox", { name: "Hide Cookies" })).toBeChecked();
  await panel.getByRole("button", { name: "Configure Schedule" }).click();
  await page.getByRole("button", { name: "Enable Schedule" }).click();
  await page.getByRole("button", { name: "Add scheduled job" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Add job" }).click();
  await expect(panel).toContainText("1 scheduled job");
  await panel.getByRole("button", { name: "Configure Workers" }).click();
  await page.getByRole("button", { name: "Enable Workers" }).click();
  await expect(page.getByRole("button", { name: "Add consumer" })).toBeDisabled();
  for (const name of ["Add queue", "Add consumer"]) {
    await page.getByRole("button", { name }).click();
    await page.getByRole("dialog").getByRole("button", { name }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await expect(panel).toContainText("1 queue · 1 consumer");
  await page.reload();
  await expect(page.getByRole("heading", { name: /^Runtime/ })).toBeVisible();
  await expect(panel).toContainText("1 module · Logging on");
  await expect(panel).toContainText("1 scheduled job");
  await expect(panel).toContainText("1 queue · 1 consumer");
});

test("pick a suite by purpose, verify its files and return to tests with Escape", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Tests", exact: true }).click();
  await page.getByRole("button", { name: "New test suite" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: "Integration" })).toBeChecked();
  await dialog.getByRole("radio", { name: "End to end" }).check();
  await expect(dialog.getByLabel("Runner", { exact: true })).toHaveValue("playwright");
  await dialog.getByRole("radio", { name: "Integration" }).check();
  await dialog.getByRole("button", { name: "Edit patterns" }).click();
  await expect(dialog.getByLabel("Included file patterns 1", { exact: true })).toHaveValue("client/tests/**/*.integration.test.*");
  await dialog.getByRole("button", { name: "Save suite" }).click();
  await expect(page.getByRole("button", { name: "Edit suite application-client-integration-vitest" })).toBeVisible();
  await page.getByRole("button", { name: "Edit test scope" }).click();
  await dialog.getByRole("combobox").selectOption("no-executable");
  await expect(dialog.getByRole("button", { name: "Save test scope" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "File placement" }).click();
  await expect(page.getByRole("region", { name: "Test placement" })).toContainText("client/tests/src");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "File placement" })).toBeFocused();
  await page.getByRole("button", { name: "Application settings" }).click();
  await expect(page.getByRole("switch", { name: "Manage Vitest tests" })).toBeChecked();
});

test("opens tests for the active workspace and saves optional package runtimes", async ({ page }) => {
  await loadFullSystem(page);
  const panel = page.getByTestId("configuration-shell");
  const owner = page.getByLabel("Active owner");
  for (const root of ["apps/api", "packages/contracts", "apps/client"]) {
    await owner.selectOption(root);
    await panel.getByRole("button", { name: "Tests", exact: true }).click();
    await expect(page.getByRole("complementary", { name: "Testing" })).toContainText(root.split("/")[1]);
    await page.keyboard.press("Escape");
    await expect(panel.getByRole("button", { name: "Tests", exact: true })).toBeFocused();
  }
  await owner.selectOption("packages/contracts");
  const dependencies = "Runtimes and dependencies";
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").getByRole("textbox").fill("dependencies");
  await page.keyboard.press("Enter");
  const settings = page.getByRole("complementary", { name: dependencies });
  await expect(settings.getByRole("checkbox", { name: "Browser" })).toBeDisabled();
  await expect(settings.getByRole("checkbox", { name: "Node.js" })).toBeDisabled();
  await expect(settings).toContainText("Required by src/index.ts");
  await settings.getByRole("checkbox", { name: "Development tools" }).check();
  await settings.getByRole("button", { name: "Save dependencies and runtimes" }).click();
  await expect(settings.getByRole("button", { name: "Save dependencies and runtimes" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("button", { name: "Configure " + dependencies })).toBeFocused();
  await page.setViewportSize({ width: 1024, height: 720 });
  await owner.selectOption("apps/api");
  await page.getByRole("button", { name: "Guide", exact: true }).click();
  await page.getByRole("button", { name: "Explore HTTP" }).click();
  await expect(page.getByRole("heading", { name: "HTTP settings" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("button", { name: "Configure HTTP" })).toBeFocused();
});


test("previews a local architecture choice, restores it after reload and returns to inheritance", async ({ page }) => {
  await page.goto("/structure");
  const openChoices = async () => {
    await page.getByRole("button", { name: "Repository actions" }).click();
    await page.getByRole("menuitem", { name: "Edit architecture choice…" }).click();
    const dialog = page.getByRole("dialog", { name: "Architecture choices" });
    await dialog.getByLabel("Scope").selectOption("unit");
    await dialog.getByLabel("Choice ID").fill("ui-local-state");
    return dialog;
  };
  let dialog = await openChoices();
  await dialog.getByLabel("Value as JSON").fill('"components-and-hooks"');
  await dialog.getByRole("button", { name: "Preview explicit value" }).click();
  const firstPreview = dialog.getByRole("region", { name: "Architecture edit preview" });
  await expect(firstPreview).toContainText("applications.client.architecture.features.orders.decisions.ui-local-state");
  await expect(firstPreview.getByRole("list", { name: "Affected recipients" })).toContainText("components-and-hooks");
  await firstPreview.getByRole("button", { name: "Apply to design" }).click();
  await expect(firstPreview).toHaveCount(0);
  await page.reload();
  dialog = await openChoices();
  await dialog.getByRole("button", { name: "Preview inheritance" }).click();
  const inherited = dialog.getByRole("region", { name: "Architecture edit preview" });
  await expect(inherited.getByRole("list", { name: "Affected recipients" })).toContainText('"components-and-hooks" → "components"');
  await inherited.getByRole("button", { name: "Apply to design" }).click();
  await expect(inherited).toHaveCount(0);
});

test("reopens changed architecture defaults and preserves explicit starter selection in an older saved draft export", async ({ page }) => {
  await page.goto("/structure");
  const uiState = page.getByRole("switch", { name: "Feature UI state" });
  if (await uiState.isChecked()) await uiState.click();
  await expect(uiState).not.toBeChecked();
  await uiState.click();
  await expect(uiState).toBeChecked();

  await page.reload();
  const restoredUiState = page.getByRole("switch", { name: "Feature UI state" });
  await expect(restoredUiState).toBeChecked();
  await page.getByRole("button", { name: "Preview seed" }).click();
  const firstDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download seed ZIP" }).click();
  const firstArchive = unzipSync(await readFile(await (await firstDownload).path()));
  const configuration = strFromU8(firstArchive[".monoatlas/config/applications/client.yaml"]);
  expect(JSON.parse(configuration)).toMatchObject({ scaffolding: { selection: { starters: false } } });
  expect(Object.keys(firstArchive)).toContain("client/src/features/orders/ui/state/store/");
  expect(firstArchive["client/src/features/orders/ui/state/store/state.ts"]).toBeUndefined();

  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((candidate) => candidate.startsWith("monoatlas.explorer.structure.project.draft.v1."));
    if (!key) throw new Error("The active browser project draft was not saved.");
    const source = localStorage.getItem(key);
    if (!source) throw new Error("The active browser project draft is empty.");
    const draft: unknown = JSON.parse(source);
    if (typeof draft !== "object" || draft === null || !("document" in draft) || typeof draft.document !== "object" ||
        draft.document === null || !("selection" in draft.document) || typeof draft.document.selection !== "object" || draft.document.selection === null ||
        !("repository" in draft) || typeof draft.repository !== "object" || draft.repository === null || !("config" in draft.repository) ||
        typeof draft.repository.config !== "object" || draft.repository.config === null || !("applications" in draft.repository.config) ||
        typeof draft.repository.config.applications !== "object" || draft.repository.config.applications === null || !("client" in draft.repository.config.applications) ||
        typeof draft.repository.config.applications.client !== "object" || draft.repository.config.applications.client === null) {
      throw new Error("The saved draft has no seed selection.");
    }
    Object.assign(draft.document.selection, { starters: true });
    const client = draft.repository.config.applications.client;
    const scaffolding = "scaffolding" in client && typeof client.scaffolding === "object" && client.scaffolding !== null ? client.scaffolding : {};
    const selection: Record<string, unknown> = "selection" in scaffolding && typeof scaffolding.selection === "object" && scaffolding.selection !== null
      ? scaffolding.selection as Record<string, unknown> : {};
    Object.assign(client, { scaffolding: { ...scaffolding, version: 1, runtime: "react-vite",
      selection: { ...selection, starters: true, excluded: selection.excluded ?? [], examples: selection.examples ?? [] } } });
    localStorage.setItem(key, JSON.stringify(draft));
  });

  await page.reload();
  await expect(page.getByRole("switch", { name: "Feature UI state" })).toBeChecked();
  await page.getByRole("button", { name: "Preview seed" }).click();
  const historicalDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download seed ZIP" }).click();
  const historicalArchive = unzipSync(await readFile(await (await historicalDownload).path()));
  expect(JSON.parse(strFromU8(historicalArchive[".monoatlas/config/applications/client.yaml"]))).toMatchObject({ scaffolding: { selection: { starters: true } } });
  expect(historicalArchive["client/src/features/orders/ui/state/store/state.ts"]).toBeDefined();
});
