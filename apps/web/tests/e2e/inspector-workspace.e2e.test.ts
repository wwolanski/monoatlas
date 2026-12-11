/*
 * @scenario-id web-inspector-workspace
 * @targets application:web
 * @scenario keeps check status inside the right-hand icon tooltip on hover and focus
 * @flow Desktop browser interaction → rendered MonoAtlas workspace → observed result.
 * @expect keeps check status inside the right-hand icon tooltip on hover and focus
 */

import { expect, test } from "@playwright/test";

import { readRepositoryDesign, repositoryDesignExportLink, setSwitchState } from "./helpers.js";

test("keeps check status inside the right-hand icon tooltip on hover and focus", async ({ page }, testInfo) => {
  await page.goto("/structure");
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
  await expect(tooltip).toContainText("Configuration: enabled. Path exception: none.");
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
  await page.goto("/structure");
  await page.getByRole("tab", { name: "Application", exact: true }).click();
  await setSwitchState(page, "Ports and adapters", true);
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const tree = page.getByRole("main", { name: "Repository explorer" });
  const search = page.getByRole("textbox", { name: "Search structure" });
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  for (const path of ["client/src/features/orders/domain", "client/src/features/orders/application/ports/operations-port.ts"]) {
    await search.fill(path);
    await tree.getByRole("button", { name: `Inspect ${path}`, exact: true }).click();
    await expect(inspector.getByRole("tab", { name: /^Checks/ })).toHaveAttribute("aria-selected", "true");
    await expect(inspector.locator(`[data-testid='node-path']`)).toHaveText(path);
  }
  await inspector.getByRole("tab", { name: "Decisions", exact: true }).click();
  await search.fill("package.json");
  await tree.getByRole("button", { name: "Inspect package.json", exact: true }).click();
  await expect(inspector.getByRole("tab", { name: "Decisions", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(inspector.getByTestId("node-path")).toHaveText("package.json");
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
  await page.goto("/structure");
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

test("follows a server rule from its module and switches to the package and repository contracts", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Repository actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Load POS/WMS full-system example" }).click({ force: true });
  await page.getByRole("button", { name: "Replace design", exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const owner = page.getByLabel("Active owner", { exact: true });
  await owner.selectOption("apps/api");
  await inspector.getByRole("region", { name: "Inspect modules" }).getByRole("button", { name: "inventory" }).click();
  await expect(inspector.locator("[data-folder-icon]")).toHaveAttribute("data-folder-icon", "module");
  const checks = inspector.getByRole("tab", { name: /^Checks/ });
  await checks.click();
  await inspector.getByRole("button", { name: "Why BOUNDARY-007 applies", exact: true }).click();
  const explanation = inspector.getByTestId("rule-inspector-content");
  await expect(explanation).toContainText("apps/api/src/modules/inventory");
  await expect(explanation).toContainText("Not run");
  await explanation.getByRole("button", { name: /^Read BOUNDARY-007:/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  const decisions = inspector.getByRole("tab", { name: "Decisions", exact: true });
  await decisions.click();
  await expect(inspector.getByRole("tabpanel")).toContainText("Ports and adapters");
  const ports = page.getByRole("switch", { name: "Ports and adapters" });
  await expect(ports).toBeChecked();
  await ports.click();
  await expect(ports).toBeFocused();
  await expect(inspector.getByRole("tabpanel").getByText("Disabled", { exact: true })).toBeVisible();
  await expect(inspector.getByRole("button", { name: "application/", exact: true })).toBeVisible();
  const preview = page.getByRole("button", { name: "Preview seed", exact: true });
  await preview.click();
  const dialog = page.getByRole("dialog", { name: "Start with this structure" });
  await expect(dialog.getByLabel("Files in workspace")).toHaveValue("apps/api");
  const search = dialog.getByLabel("Filter generated files", { exact: true });
  await dialog.getByLabel("Files in workspace").selectOption("@root");
  await search.fill(".monoatlas/config.yaml");
  await expect(dialog.getByRole("radio", { name: ".monoatlas/config.yaml", exact: true })).toBeChecked();
  await expect(dialog.getByTestId("seed-content-preview")).toContainText('"ports-and-adapters": false');
  await dialog.getByRole("button", { name: "Close seed preview" }).click();
  await ports.click();
  await expect(inspector.getByRole("button", { name: "application/ports/", exact: true })).toBeVisible();
  await expect(preview).toBeEnabled();
  await owner.selectOption("packages/core");
  await expect(decisions).toHaveAttribute("aria-selected", "true");
  await expect(inspector.getByRole("tabpanel")).toContainText("Package contract");
  await checks.click();
  const count = await inspector.getByTestId("node-rule-row").count();
  expect(count).toBeGreaterThan(0);
  await expect(checks).toHaveAccessibleName(`Checks ${count}`);
  await inspector.getByRole("button", { name: /^Why .* applies$/ }).first().click();
  await expect(inspector.getByTestId("rule-inspector-content")).toContainText("packages/core");
  await page.getByRole("textbox", { name: "Search structure" }).fill(".monoatlas");
  const configPath = page.getByRole("button", { name: "Inspect .monoatlas/config.yaml", exact: true });
  const expandConfig = page.getByRole("button", { name: "Expand .monoatlas", exact: true });
  if (await expandConfig.count()) await expandConfig.click();
  await expect(configPath).toBeVisible();
  await configPath.click();
  await inspector.getByRole("tab", { name: "Overview" }).click();
  await expect(inspector.getByRole("heading", { name: "Configuration layout" })).toBeVisible();
  await inspector.getByText("Full file content", { exact: true }).click();
  await expect(inspector.getByTestId("seed-content-preview")).toContainText('"catalogVersion"');
  await expect(page.locator('[data-tree-path*="/.monoatlas"]')).toHaveCount(0);
  await preview.click();
  await expect(dialog.getByLabel("Files in workspace")).toHaveValue("@root");
  await expect(dialog.getByRole("radio", { name: ".monoatlas/config.yaml", exact: true })).toBeChecked();
});

test("previews the repository example while editing the client and API owners", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Repository actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Load POS/WMS full-system example" }).click({ force: true });
  await page.getByRole("button", { name: "Replace design", exact: true }).click();
  const owner = page.getByLabel("Active owner", { exact: true });
  await owner.selectOption("apps/client");
  const apiConnections = page.getByTestId("api-connections");
  await expect(apiConnections).toBeVisible();
  await expect(apiConnections).toContainText("inventory");
  await expect(apiConnections).toContainText("GET /api/v1/inventory/:sku/availability");
  await expect(apiConnections).toContainText("POST /api/v1/inventory/reservations");
  const initialExport = await repositoryDesignExportLink(page).getAttribute("href");
  const initialSystem = readRepositoryDesign(decodeURIComponent(initialExport!.split(",")[1])).config.system;
  expect(initialSystem).toBeDefined();
  const config = page.getByRole("complementary", { name: "Configuration" });
  await config.getByRole("tab", { name: "Tests", exact: true }).click();
  const clientSuites = config.getByRole("region", { name: "Test suites" });
  await expect(clientSuites).toContainText("client-unit");
  await expect(clientSuites).toContainText("client-browser");
  await config.getByRole("tab", { name: "Project", exact: true }).click();
  await config.getByRole("tab", { name: "Application", exact: true }).click();
  await config.getByRole("switch", { name: "Ports and adapters", exact: true }).check();
  const afterClientEdit = await repositoryDesignExportLink(page).getAttribute("href");
  expect(readRepositoryDesign(decodeURIComponent(afterClientEdit!.split(",")[1])).config.system).toEqual(initialSystem);
  await config.getByRole("tab", { name: "Project", exact: true }).click();
  await expect(apiConnections).toContainText("GET /api/v1/inventory/:sku/availability");
  await expect(apiConnections).toContainText("POST /api/v1/inventory/reservations");
  const preview = page.getByRole("button", { name: "Preview seed", exact: true });
  await preview.click();
  const dialog = page.getByRole("dialog", { name: "Start with this structure" });
  await dialog.getByLabel("Filter generated files", { exact: true }).fill("_reserve-stock.example.ts");
  await expect(dialog.getByRole("radio", { name: "apps/client/src/features/inventory/domain/examples/_reserve-stock.example.ts", exact: true })).toBeChecked();
  await expect(dialog.getByTestId("seed-content-preview")).toContainText("reserveStock");
  await dialog.getByLabel("Files in workspace").selectOption("@root");
  await dialog.getByLabel("Filter generated files", { exact: true }).fill(".monoatlas/config.yaml");
  await expect(dialog.getByRole("radio", { name: ".monoatlas/config.yaml", exact: true })).toBeChecked();
  await expect(dialog.getByTestId("seed-content-preview")).toContainText('"ports-and-adapters": true');
  await dialog.getByRole("button", { name: "Close seed preview" }).click();

  await owner.selectOption("apps/api");
  const apiOperations = page.getByTestId("api-operations");
  await expect(apiOperations).toHaveCount(0);
  await config.getByRole("tab", { name: "API operations", exact: true }).click();
  await expect(apiOperations).toBeVisible();
  await expect(apiOperations).toContainText("GET /api/v1/inventory/:sku/availability");
  await expect(apiOperations).toContainText("POST /api/v1/inventory/reservations");
  await config.getByRole("tab", { name: "Tests", exact: true }).click();
  await expect(config.getByRole("region", { name: "Test suites" })).toContainText("api-integration");
  await owner.selectOption("packages/contracts");
  await config.getByRole("tab", { name: "Tests", exact: true }).click();
  await expect(config.getByRole("region", { name: "Test suites" })).toContainText("contracts-unit");
  await owner.selectOption("packages/core");
  await config.getByRole("tab", { name: "Tests", exact: true }).click();
  await expect(config.getByRole("region", { name: "Test suites" })).toContainText("core-unit");
  await owner.selectOption("apps/api");
  await config.getByRole("tab", { name: "Project", exact: true }).click();
  const modules = config.getByRole("region", { name: "Modules" });
  await modules.getByRole("textbox", { name: "New module name" }).fill("billing");
  await modules.getByRole("button", { name: "Add", exact: true }).click();
  await expect(modules.getByRole("button", { name: "billing", exact: true })).toBeVisible();
  await config.getByRole("tab", { name: "Runtime", exact: true }).click();
  await config.getByRole("button", { name: "Configure HTTP", exact: true }).click();
  const http = config.getByRole("complementary", { name: "HTTP settings", exact: true });
  const billingRoutes = http.getByRole("checkbox", { name: "HTTP module billing", exact: true });
  await expect(billingRoutes).not.toBeChecked();
  await billingRoutes.check();
  await http.getByRole("button", { name: "Close HTTP settings", exact: true }).click();
  const editedExport = await repositoryDesignExportLink(page).getAttribute("href");
  expect(readRepositoryDesign(decodeURIComponent(editedExport!.split(",")[1])).config.system).toEqual(initialSystem);
  await config.getByRole("tab", { name: "API operations", exact: true }).click();
  await expect(apiOperations).toContainText("GET /api/v1/inventory/:sku/availability");
  await expect(apiOperations).toContainText("POST /api/v1/inventory/reservations");
  await preview.click();
  await dialog.getByLabel("Filter generated files", { exact: true }).fill("build-app.ts");
  await expect(dialog.getByTestId("seed-content-preview")).toContainText('from "./index.ts"');
  await dialog.getByLabel("Filter generated files", { exact: true }).fill("apps/api/src/app/assembly/index.ts");
  await expect(dialog.getByTestId("seed-content-preview")).toContainText("../../modules/billing/register-http.ts");
  await dialog.getByLabel("Filter generated files", { exact: true }).fill("nothing matches");
  await expect(dialog.getByText("No files match this selection.")).toBeVisible();
});
