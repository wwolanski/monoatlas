/*
 * @scenario-id web-repository-owner-context
 * @targets application:web
 * @scenario separates contract history for an application and package with the same ID
 * @flow Desktop browser interaction → rendered MonoAtlas workspace → observed result.
 * @expect separates contract history for an application and package with the same ID
 */

import { expect, test } from "@playwright/test";
import { createRepositoryDesign, materializeArchitecture } from "@monoatlas/analyzer/architecture";
import type { RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

test("mutes HTTP transport only when the application has no feature using it", async ({ page }) => {
  await page.goto("/structure");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  const backend = configuration.getByRole("tab", { name: "Backend", exact: true });
  const transport = configuration.getByRole("region", { name: "HTTP transport", exact: true });
  const configureTransport = transport.getByRole("button", { name: "Configure HTTP transport", exact: true });

  await backend.click();
  await expect(transport).toHaveAttribute("data-muted", "true");
  await expect(transport).toContainText("No active integrations");
  await configureTransport.click();
  await expect(configuration.getByRole("combobox", { name: "HTTP client", exact: true })).toBeVisible();
  await configuration.getByRole("button", { name: "Close HTTP transport settings", exact: true }).click();

  const units = ["checkout", "billing"];
  const config = repositoryModelConfig({
    apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units }],
    servers: [], packages: [], unmanaged: [],
  }) as RepositoryModelConfig;
  const design = createRepositoryDesign({ ...config, applications: { storefront: {
    ...config.applications.storefront,
    architecture: materializeArchitecture({ version: 2, features: {
      billing: { extensions: { "backend-integration": true } },
    } }, { featureNames: units }),
  } } });
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({
    name: "mixed-integration.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  await configuration.getByLabel("Active owner", { exact: true }).selectOption("apps/storefront");
  await backend.click();
  await configuration.getByLabel("Active feature", { exact: true }).selectOption("checkout");
  await expect(configuration.getByRole("switch", { name: "Backend integration", exact: true })).not.toBeChecked();
  await expect(transport).not.toHaveAttribute("data-muted", "true");
  await expect(transport).toContainText("Used by 1 feature");
});

test("separates contract history for an application and package with the same ID", async ({ page }) => {
  const config = repositoryModelConfig({
    apps: [
      { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
      { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders"] },
      { id: "contracts", workspaceId: "contracts-app", root: "apps/contracts", units: ["orders"] },
    ],
  }) as RepositoryModelConfig;
  expect(config.packages.contracts).toBeDefined();

  await page.goto("/structure");
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({
    name: "same-owner-id.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(createRepositoryDesign(config))),
  });

  const activeOwner = page.getByRole("combobox", { name: "Active owner", exact: true });
  await expect(activeOwner.getByRole("option", { name: "contracts · React client", exact: true })).toHaveCount(1);
  await expect(activeOwner.getByRole("option", { name: "contracts · Package", exact: true })).toHaveCount(1);
  await activeOwner.selectOption("apps/contracts");
  await expect(activeOwner).toHaveValue("apps/contracts");

  await page.getByRole("tablist", { name: "Configuration categories" }).getByRole("tab", { name: "UI", exact: true }).click();
  await page.getByRole("button", { name: "Configure React UI", exact: true }).click();
  const modelPlacement = page.getByRole("combobox", { name: "Presentation model placement", exact: true });
  await modelPlacement.click();
  await page.getByRole("radiogroup", { name: "Presentation model placement", exact: true })
    .getByRole("radio", { name: "Model directory", exact: true }).click();

  const openHistory = async () => {
    await page.getByRole("button", { name: "Contract changes", exact: true }).click();
    return page.getByRole("dialog", { name: "Contract changes", exact: true });
  };
  const applicationHistory = await openHistory();
  await expect(applicationHistory).toContainText("1 edit");
  await expect(applicationHistory.getByRole("button", { name: /^Inspect edit \d+$/ })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(applicationHistory).toHaveCount(0);

  await activeOwner.selectOption("packages/contracts");
  await expect(activeOwner).toHaveValue("packages/contracts");
  const packageHistory = await openHistory();
  await expect(packageHistory.getByText("No contract changes yet", { exact: true })).toBeVisible();
  await expect(packageHistory.getByRole("button", { name: /^Inspect edit \d+$/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await activeOwner.selectOption("apps/contracts");
  await expect(activeOwner).toHaveValue("apps/contracts");
  const returnedApplicationHistory = await openHistory();
  await expect(returnedApplicationHistory.getByText("No contract changes yet", { exact: true })).toBeVisible();
  await expect(returnedApplicationHistory.getByRole("button", { name: /^Inspect edit \d+$/ })).toHaveCount(0);
});

test("starts owner navigation on Project and switches React features without leaving architecture settings", async ({ page }) => {
  const config = repositoryModelConfig({
    apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders", "billing"] }],
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["auth", "gang", "thirdmodule"] }],
    packages: [],
    unmanaged: [],
  }) as RepositoryModelConfig;
  await page.goto("/structure");
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({
    name: "multi-unit-owners.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(createRepositoryDesign(config))),
  });

  const owner = page.getByLabel("Active owner", { exact: true });
  const sidebar = page.getByRole("complementary", { name: "Configuration", exact: true });
  const tabs = sidebar.getByRole("tablist", { name: "Configuration categories", exact: true });

  await owner.selectOption("apps/storefront");
  await expect(tabs.getByRole("tab", { name: "Project", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(tabs.getByRole("tab", { name: "Features", exact: true })).toHaveCount(0);
  const featureList = sidebar.getByRole("region", { name: "Features", exact: true });
  await expect(featureList.getByRole("button", { name: "orders", exact: true })).toBeVisible();
  await featureList.getByRole("button", { name: "orders", exact: true }).click();

  await tabs.getByRole("tab", { name: "UI", exact: true }).click();
  await sidebar.getByRole("button", { name: "Configure React UI", exact: true }).click();
  const modelPlacement = sidebar.getByRole("combobox", { name: "Presentation model placement", exact: true });
  await modelPlacement.click();
  await page.getByRole("radiogroup", { name: "Presentation model placement", exact: true })
    .getByRole("radio", { name: "Model directory", exact: true }).click();
  const featureSelector = sidebar.getByRole("combobox", { name: "Active feature", exact: true });
  await featureSelector.selectOption("billing");
  await expect(tabs.getByRole("tab", { name: "UI", exact: true })).toHaveAttribute("aria-selected", "true");
  await modelPlacement.click();
  await page.getByRole("radiogroup", { name: "Presentation model placement", exact: true })
    .getByRole("radio", { name: "Beside components", exact: true }).click();
  await expect(modelPlacement).toContainText("Beside components");
  await featureSelector.selectOption("orders");
  await expect(modelPlacement).toContainText("Model directory");
  await featureSelector.selectOption("billing");
  await expect(modelPlacement).toContainText("Beside components");
  await featureSelector.selectOption("orders");
  await expect(tabs.getByRole("tab", { name: "UI", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(modelPlacement).toContainText("Model directory");
  await tabs.getByRole("tab", { name: "Project", exact: true }).click();
  const projectFeatureSelector = sidebar.getByRole("combobox", { name: "Active feature", exact: true });
  await projectFeatureSelector.selectOption("billing");
  await expect(tabs.getByRole("tab", { name: "Project", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("shows server modules on Project and changes the active module in place", async ({ page }) => {
  const config = repositoryModelConfig({
    apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders", "billing"] }],
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["auth", "gang", "thirdmodule"] }],
    packages: [],
    unmanaged: [],
  }) as RepositoryModelConfig;
  await page.goto("/structure");
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({
    name: "multi-module-server.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(createRepositoryDesign(config))),
  });

  const owner = page.getByLabel("Active owner", { exact: true });
  await owner.selectOption("services/api");
  const sidebar = page.getByRole("complementary", { name: "Configuration", exact: true });
  const tabs = sidebar.getByRole("tablist", { name: "Configuration categories", exact: true });
  await expect(tabs.getByRole("tab", { name: "Project", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(tabs.getByRole("tab", { name: "Modules", exact: true })).toHaveCount(0);
  const moduleList = sidebar.getByRole("region", { name: "Modules", exact: true });
  await expect(moduleList.getByRole("button", { name: "auth", exact: true })).toBeVisible();
  await expect(sidebar.getByRole("combobox", { name: "Active module", exact: true })).toHaveCount(0);

  await moduleList.getByRole("button", { name: "auth", exact: true }).click();
  const activeModule = sidebar.getByRole("combobox", { name: "Active module", exact: true });
  await expect(activeModule).toHaveValue("auth");
  const ports = sidebar.getByRole("switch", { name: "Ports and adapters", exact: true });
  await expect(ports).toBeVisible();
  await expect(ports).toBeChecked();
  await ports.uncheck();
  await activeModule.selectOption("gang");
  await expect(tabs.getByRole("tab", { name: "Project", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(ports).toBeChecked();
  await activeModule.selectOption("auth");
  await expect(ports).not.toBeChecked();

  await activeModule.selectOption("thirdmodule");
  const remove = sidebar.getByRole("button", { name: "Remove module thirdmodule", exact: true });
  await remove.click();
  await expect(sidebar.getByText("Remove thirdmodule and its settings from the design?", { exact: true })).toBeVisible();
  await activeModule.selectOption("auth");
  await expect(sidebar.getByText("Remove thirdmodule and its settings from the design?", { exact: true })).toHaveCount(0);
  await expect(sidebar.getByRole("switch", { name: "Ports and adapters", exact: true })).not.toBeChecked();
});

test("keeps repository pages and owner pages available across applications, servers, and packages", async ({ page }) => {
  const config = repositoryModelConfig() as RepositoryModelConfig;
  await page.goto("/structure");
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({
    name: "owner-sections.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(createRepositoryDesign(config))),
  });

  const owner = page.getByLabel("Active owner", { exact: true });
  const sidebar = page.getByRole("complementary", { name: "Configuration", exact: true });
  const tabs = page.getByRole("tablist", { name: "Configuration categories", exact: true });

  await owner.selectOption({ label: "Repository settings" });
  await expect(tabs.getByRole("tab", { name: "Project", exact: true })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: "Seed", exact: true })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: "Application", exact: true })).toHaveCount(0);

  await owner.selectOption("services/api");
  await expect(tabs.getByRole("tab", { name: "Project", exact: true })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: "Modules", exact: true })).toHaveCount(0);
  await expect(tabs.getByRole("tab", { name: "Seed", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Modules", exact: true })).toBeVisible();

  await owner.selectOption("packages/contracts");
  await expect(tabs.getByRole("tab", { name: "Project", exact: true })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: "Dependencies", exact: true })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: "Seed", exact: true })).toHaveCount(0);
  await tabs.getByRole("tab", { name: "Dependencies", exact: true }).click();
  await sidebar.getByRole("button", { name: "About runtimes and dependencies", exact: true }).click();
  const packageGuide = page.getByRole("dialog", { name: "Runtimes and dependencies", exact: true });
  await expect(packageGuide).toContainText("Supported runtimes describe where consumers can execute this package.");
  await packageGuide.getByRole("button", { name: "Done", exact: true }).click();
  await sidebar.getByRole("button", { name: "Configure Runtimes and dependencies", exact: true }).click();
  const packageSettings = sidebar.getByRole("complementary", { name: "Runtimes and dependencies settings", exact: true });
  const closePackageSettings = packageSettings.getByRole("button", { name: "Close Runtimes and dependencies settings", exact: true });
  await closePackageSettings.click();
  await expect(sidebar.getByRole("button", { name: "Configure Runtimes and dependencies", exact: true })).toBeFocused();
  await sidebar.getByRole("button", { name: "Configure Runtimes and dependencies", exact: true }).click();
  await expect(packageSettings.getByRole("checkbox", { name: "Browser", exact: true })).toBeVisible();

  await owner.selectOption("apps/storefront");
  await tabs.getByRole("tab", { name: "Project", exact: true }).click();
  const project = page.getByRole("tabpanel", { name: "Project", exact: true });
  await expect(project.getByRole("region", { name: "Features", exact: true })).toBeVisible();
  await project.getByRole("button", { name: "orders", exact: true }).click();
  await expect(project.getByRole("textbox", { name: "Feature name", exact: true })).toHaveValue("orders");
  await expect(tabs.getByRole("tab", { name: "Seed", exact: true })).toHaveCount(0);
});
