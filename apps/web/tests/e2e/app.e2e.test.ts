/*
 * @scenario-id web-app
 * @targets application:web
 * @scenario edits application identity and root, derives paths, and exports only authored application data
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect edits application identity and root, derives paths, and exports only authored application data
 */

import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

import type { Locator, Page, TestInfo } from "@playwright/test";
import { createReferenceArchitecture } from "@repoatlas/analyzer/architecture";
import { lintMessageRegistry } from "@repoatlas/analyzer/registry";

import { createActiveClientSeedDesign, ownerArchitectureEntries, projectActiveClientSeedArchitecture, readRepositoryDesign, setSwitchState } from "./helpers.js";

const STRUCTURE_URL = "/structure";
const RULES_URL = "/rules";
const REGISTRY_RULE_COUNT = Object.values(lintMessageRegistry as Record<string, Record<string, unknown>>)
  .reduce((total, messages) => total + Object.keys(messages).length, 0);

async function capturePage(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await page.screenshot({
    path: testInfo.outputPath(`${name}.png`),
    fullPage: true,
    animations: "disabled",
  });
}

const configurationSettingModules: Record<string, string> = {
  "Use-case organization": "Application",
  "API operations": "Backend integration",
  "State selectors": "Feature application state",
  "API contracts": "Backend integration",
  "HTTP client": "HTTP transport",
  "Backend integration profile": "Backend integration",
  "Cache invalidation": "Server cache",
  "Server cache library": "Server cache",
  "Global state implementation": "Global state",
  "Global state selectors": "Global state",
  "UI state selectors": "Feature UI state",
  "Shared UI state implementation": "Feature UI state",
  "UI state binding": "Feature UI state",
  "UI state writes": "Feature UI state",
  "Workflow engine": "Workflow state",
  "Zustand subscription strategy": "Feature UI state",
  "Presentation hooks placement": "React UI",
  "Presentation model placement": "React UI",
  "Presentation mapper placement": "React UI",
  "Presentation formatter placement": "React UI",
  "React local state policy": "React UI",
};

async function openModuleSettings(page: Page, module: string): Promise<void> {
  const button = page.getByRole("button", { name: `Configure ${module}`, exact: true });
  if (await button.count() && await button.getAttribute("aria-expanded") !== "true") await button.click();
}

async function chooseRadixOption(page: Page, label: string, option: string): Promise<void> {
  const toggle = page.getByRole("switch", { name: label, exact: true });
  if (!(["On", "Off"].includes(option) && await toggle.count())) {
    const module = configurationSettingModules[label];
    if (module) await openModuleSettings(page, module);
  }
  if (["On", "Off"].includes(option) && await toggle.count()) {
    if (await toggle.getAttribute("aria-checked") !== String(option === "On")) await toggle.click();
    return;
  }
  const trigger = page.getByRole("combobox", { name: label, exact: true });
  await trigger.click();
  await page.getByRole("radio", { name: option, exact: true }).click();
}

async function expandPathIfNeeded(scope: Locator, path: string): Promise<void> {
  const expand = scope.getByRole("button", { name: `Expand ${path}`, exact: true });
  if (await expand.count()) await expand.click();
}

function inspectButton(scope: Locator, path: string): Locator {
  return scope.getByRole("button", { name: `Inspect ${path}`, exact: true });
}

async function selectConfigurationCategory(page: Page, category: "Project" | "Application" | "Backend" | "State" | "UI" | "Seed"): Promise<void> {
  const configuration = page.getByRole("complementary", { name: "Configuration" });
  await configuration.getByRole("tablist", { name: "Configuration categories" })
    .getByRole("tab", { name: category, exact: true }).click();
}

async function selectRepositoryScope(page: Page): Promise<void> {
  await page.getByRole("combobox", { name: "Active owner", exact: true }).selectOption({ label: "Repository settings" });
}

async function selectClientScope(page: Page): Promise<void> {
  await page.getByRole("combobox", { name: "Active owner", exact: true }).selectOption("client");
}

async function selectRepositorySeed(page: Page): Promise<void> {
  await selectRepositoryScope(page);
  await selectConfigurationCategory(page, "Seed");
}

async function openFeatureDetails(page: Page, featureName = "orders"): Promise<void> {
  const configuration = page.getByRole("complementary", { name: "Configuration" });
  const featureNameField = configuration.getByRole("textbox", { name: "Feature name", exact: true });
  if (await featureNameField.count()) {
    if (await featureNameField.inputValue() !== featureName) await featureNameField.fill(featureName);
    return;
  }
  const back = configuration.getByRole("button", { name: "All features", exact: true });
  if (await back.count()) await back.click();
  await configuration.getByRole("button", { name: featureName, exact: true }).click();
}

test.describe("repository structure explorer", () => {
  test("edits application identity and root, derives paths, and exports only authored application data", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    const identity = configuration.getByRole("textbox", { name: "Application identity", exact: true });
    const root = configuration.getByRole("textbox", { name: "Application root", exact: true });
    await expect(identity).toHaveValue("client");
    await expect(root).toHaveValue("client");
    await expect(configuration.locator(`[data-testid='application-derived-paths']`)).toContainText("client/src");
    await expect(configuration.locator(`[data-testid='application-derived-paths']`)).toContainText("client/tests");
    await identity.fill("storefront");
    await root.fill("../outside");
    await expect(root).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("button", { name: "Preview seed" })).toBeDisabled();
    await openFeatureDetails(page);
    await expect(configuration.getByRole("textbox", { name: "Feature name", exact: true })).toHaveAttribute("aria-invalid", "false");
    await configuration.getByRole("button", { name: "All features", exact: true }).click();
    await root.fill("apps/storefront");
    await expect(root).toHaveAttribute("aria-invalid", "false");
    await expect(configuration.locator(`[data-testid='application-derived-paths']`)).toContainText("apps/storefront/src");
    await expect(configuration.locator(`[data-testid='application-derived-paths']`)).toContainText("apps/storefront/src/features");
    await expect(configuration.locator(`[data-testid='application-derived-paths']`)).toContainText("apps/storefront/tests");
    await page.getByRole("button", { name: "Preview seed" }).click();
    const dialog = page.getByRole("dialog", { name: "Start with this structure" });
    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download design JSON" }).click();
    const download = await downloadPromise;
    const { config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
    const design = createActiveClientSeedDesign(repositoryConfig);
    expect(design.applications).toMatchObject({ storefront: { kind: "react-client", root: "apps/storefront", testing: {
      runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "v8",
    } } });
    expect(design.paths).toEqual({ source: "apps/storefront/src", features: "apps/storefront/src/features", tests: "apps/storefront/tests", packages: null });
    await expect(dialog.getByRole("radio", { name: "apps/storefront/src/app/main.ts", exact: true })).toHaveCount(1);
    await page.keyboard.press("Escape");
    await configuration.getByRole("button", { name: "Reset configuration" }).click();
    await expect(identity).toHaveValue("client");
    await expect(root).toHaveValue("client");
  });

  for (const scenario of [
    { category: "State", extension: "Feature application state", decision: "State selectors", id: "state-selectors", option: "Selectors directory", path: "client/src/features/orders/application/state" },
    { category: "Backend", extension: "Backend integration", decision: "API contracts", id: "api-contracts", option: "DTO boundary", path: "client/src/features/orders/infrastructure/api" },
    { category: "State", extension: "Server cache", decision: "Cache invalidation", id: "cache-invalidation", option: "Application events", path: "client/src/features/orders/application/events" },
  ] as const) {
    test(`removes ${scenario.extension} from both trees and seed after changing its options`, async ({ page }) => {
      await page.goto(STRUCTURE_URL);
      if (scenario.extension === "Server cache") {
        await selectConfigurationCategory(page, "Backend");
        await setSwitchState(page, "Backend integration", true);
      }
      await selectConfigurationCategory(page, scenario.category);
      await setSwitchState(page, scenario.extension, false);
      await setSwitchState(page, scenario.extension, true);
      await chooseRadixOption(page, scenario.decision, scenario.option);
      await page.getByRole("textbox", { name: "Search structure" }).fill(scenario.path);
      const tree = page.getByRole("main", { name: "Repository explorer" });
      await expect(inspectButton(tree, scenario.path)).toBeVisible();
      await chooseRadixOption(page, scenario.extension, "Off");
      await expect(page.locator(`[data-testid='projection-error']`)).toHaveCount(0);
      await expect(inspectButton(tree, scenario.path)).toHaveCount(0);
      await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
      await expect(inspectButton(tree, scenario.path)).toHaveCount(0);
      await page.getByRole("button", { name: "Seed output", exact: true }).click();
      await page.getByRole("button", { name: "Preview seed" }).click();
      const dialog = page.getByRole("dialog", { name: "Start with this structure" });
      await expect(dialog).not.toContainText(scenario.path);
      await expect(dialog.getByTestId("seed-command-preview")).not.toContainText(`"${scenario.id}": "`);
    });
  }

  test("shows the native shared UI runtime and exports its configuration", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    await selectConfigurationCategory(page, "State");
    const stateSwitch = page.getByRole("switch", { name: "Feature UI state", exact: true });
    await setSwitchState(page, "Feature UI state", false);
    await expect(stateSwitch).toHaveAttribute("aria-checked", "false");
    await setSwitchState(page, "Feature UI state", true);
    await chooseRadixOption(page, "UI state selectors", "Selectors directory");
    await chooseRadixOption(page, "Shared UI state implementation", "React reducer + context");
    await chooseRadixOption(page, "UI state binding", "Separate hooks");

    const path = "client/src/features/orders/ui/providers/ui-state";
    await page.getByRole("textbox", { name: "Search structure" }).fill(path);
    const tree = page.getByRole("main", { name: "Repository explorer" });
    await inspectButton(tree, path).click();

    const contract = page.getByRole("region", { name: "State contract" });
    await expect(contract).toContainText("Runtime");
    await expect(contract).toContainText("React reducer + context");
    await expect(contract).toContainText("Runtime available");

    await selectConfigurationCategory(page, "State");
    await chooseRadixOption(page, "UI state binding", "Separate hooks");
    const binding = page.getByRole("combobox", { name: "UI state binding" });
    await binding.click();
    await expect(page.getByRole("radio", { name: "Direct consumption" })).toBeDisabled();
    await expect(page.getByText("Current choice is unavailable", { exact: false })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Preview seed" }).click();
    const dialog = page.getByRole("dialog", { name: "Start with this structure" });
    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download design JSON" }).click();
    const download = await downloadPromise;
    const { config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
    const design = createActiveClientSeedDesign(repositoryConfig);
    const reference = createReferenceArchitecture({ architecture: projectActiveClientSeedArchitecture(design), paths: design.paths, featureName: "orders" });
    expect(reference.decisionRecord.find(({ id }) => id === "ui-state-engine"))
      .toMatchObject({ value: "react", active: true, source: "feature" });
    expect(reference.decisionRecord.find(({ id }) => id === "ui-state-binding"))
      .toMatchObject({ value: "hooks", active: true, source: "feature" });
    expect(reference.decisionRecord.find(({ id }) => id === "ui-state-selectors"))
      .toMatchObject({ value: "directory", active: true });
  });

  test("keeps the fixed hook directory separate from the shared state binding", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    const tree = page.getByRole("main", { name: "Repository explorer" });
    const hooks = "client/src/features/orders/ui/hooks";
    const stateHooks = `${hooks}/ui-state`;
    await selectConfigurationCategory(page, "State");
    await setSwitchState(page, "Feature application state", false);
    await setSwitchState(page, "Feature UI state", true);
    await openModuleSettings(page, "Feature UI state");
    await chooseRadixOption(page, "Shared UI state implementation", "React reducer + context");
    await configuration.getByRole("button", { name: "About Shared UI state implementation", exact: true }).click();
    const learningDialog = page.getByRole("dialog", { name: "Shared UI state implementation" });
    await expect(learningDialog).toContainText("Separate hooks is a RepoAtlas integration convention, not a React requirement.");
    await page.keyboard.press("Escape");
    await page.getByRole("combobox", { name: "UI state binding" }).click();
    await expect(page.getByRole("radio", { name: "Direct consumption", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");

    await selectConfigurationCategory(page, "UI");
    await openModuleSettings(page, "React UI");
    await expect(configuration.getByRole("combobox", { name: "Presentation hooks placement" })).toHaveCount(0);
    await expect(configuration.getByLabel("Presentation hooks placement", { exact: true })).toContainText("UI hooks boundary");
    await page.getByRole("textbox", { name: "Search structure" }).fill(hooks);
    await tree.getByRole("button", { name: "Architecture contract", exact: true }).click();
    await expect(inspectButton(tree, stateHooks)).toBeVisible();
    await tree.getByRole("button", { name: "Seed output", exact: true }).click();
    await expect(inspectButton(tree, stateHooks)).toBeVisible();

    await selectConfigurationCategory(page, "State");
    await openModuleSettings(page, "Feature UI state");
    await expect(page.getByRole("combobox", { name: "UI state binding" })).toContainText("Separate hooks");
    await chooseRadixOption(page, "Shared UI state implementation", "Zustand v5");
    await chooseRadixOption(page, "UI state binding", "Direct consumption");
    await expect(inspectButton(tree, stateHooks)).toHaveCount(0);
    await tree.getByRole("button", { name: "Architecture contract", exact: true }).click();
    await expect(inspectButton(tree, hooks)).toBeVisible();
    await selectConfigurationCategory(page, "UI");
    await openModuleSettings(page, "React UI");
    await expect(configuration.getByRole("combobox", { name: "Presentation hooks placement" })).toHaveCount(0);
    await expect(configuration.getByLabel("Presentation hooks placement", { exact: true })).toContainText("UI hooks boundary");
    await expect(inspectButton(tree, hooks)).toBeVisible();
  });

  test("removes an unavailable product-filter example when shared state choices change", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    await selectConfigurationCategory(page, "UI");
    await chooseRadixOption(page, "Presentation model placement", "Model directory");
    await selectConfigurationCategory(page, "State");
    await setSwitchState(page, "Feature UI state", true);
    await selectRepositorySeed(page);
    const example = page.getByRole("checkbox", { name: "Include Product filters example for orders" });
    await expect(example).toBeEnabled();
    await example.check();

    await selectClientScope(page);
    await selectConfigurationCategory(page, "State");
    await chooseRadixOption(page, "Shared UI state implementation", "Custom external store");
    await expect(page.getByRole("status").filter({ hasText: "Removed unavailable example: Product filters" })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Preview seed" })).toBeEnabled();
    await selectRepositorySeed(page);
    await expect(example).not.toBeChecked();

    await selectClientScope(page);
    await selectConfigurationCategory(page, "State");
    await chooseRadixOption(page, "Shared UI state implementation", "React reducer + context");
    await selectRepositorySeed(page);
    await example.check();
    await selectClientScope(page);
    await selectConfigurationCategory(page, "State");
    await chooseRadixOption(page, "Feature UI state", "Off");
    await expect(page.getByRole("status").filter({ hasText: "Removed unavailable example: Product filters" })).toBeVisible();
    const tree = page.getByRole("main", { name: "Repository explorer" });
    await tree.getByRole("button", { name: "Seed output", exact: true }).click();
    for (const path of ["client/src/features/orders/ui/hooks", "client/src/features/orders/ui/model"]) {
      await expect(inspectButton(tree, path)).toHaveCount(0);
    }
    await tree.getByRole("button", { name: "Architecture contract", exact: true }).click();
    for (const path of ["client/src/features/orders/ui/hooks", "client/src/features/orders/ui/model"]) {
      await page.getByRole("textbox", { name: "Search structure" }).fill(path);
      await expect(inspectButton(tree, path)).toBeVisible();
    }
  });

  test("explains that local React state does not need the shared state extension", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    await page.getByRole("button", { name: "Tree guide" }).click();
    await expect(page.getByText("React local state is always available", { exact: false })).toBeVisible();
    await expect(page.getByText("Shared UI state only when a value needs to be shared", { exact: false })).toBeVisible();
  });

  test("exports the XState runtime and keeps workflow selection independent", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    await selectConfigurationCategory(page, "State");
    await chooseRadixOption(page, "Workflow state", "On");
    await chooseRadixOption(page, "Workflow engine", "XState v5");
    const path = "client/src/features/orders/application/state/workflows";
    await page.getByRole("textbox", { name: "Search structure" }).fill(path);
    const tree = page.getByRole("main", { name: "Repository explorer" });
    await inspectButton(tree, path).click();
    const contract = page.getByRole("region", { name: "State contract" });
    await expect(contract).toContainText("Runtime available");
    await page.getByRole("button", { name: "Preview seed" }).click();
    const dialog = page.getByRole("dialog", { name: "Start with this structure" });
    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download design JSON" }).click();
    const download = await downloadPromise;
    const { config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
    const design = createActiveClientSeedDesign(repositoryConfig);
    expect(design.architecture.features.orders.decisions["workflow-engine"]).toBe("xstate");
    expect(design.architecture.features.orders.decisions["state-engine"]).not.toBe("zustand");
    await dialog.getByRole("button", { name: "Close seed preview" }).click();
    await chooseRadixOption(page, "Workflow engine", "Custom workflow");
    await expect(contract).toContainText("Contract only");
    await chooseRadixOption(page, "Workflow engine", "XState v5");
    await expect(contract).toContainText("Runtime available");
  });

  test("exports Zustand runtime and independent subscription strategy", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    await selectConfigurationCategory(page, "State");
    await chooseRadixOption(page, "Feature UI state", "On");
    await chooseRadixOption(page, "Shared UI state implementation", "Zustand v5");
    await chooseRadixOption(page, "Zustand subscription strategy", "Atomic reads");
    await chooseRadixOption(page, "UI state selectors", "Selectors directory");

    const path = "client/src/features/orders/ui/state/store";
    await page.getByRole("textbox", { name: "Search structure" }).fill(path);
    const tree = page.getByRole("main", { name: "Repository explorer" });
    await inspectButton(tree, path).click();
    const contract = page.getByRole("region", { name: "State contract" });
    await expect(contract).toContainText("Zustand v5");
    await expect(contract).toContainText("Runtime available");
    await expect(contract).toContainText("New seeds include an editable runtime");
    await expect(contract).toContainText("Atomic reads");

    await chooseRadixOption(page, "Shared UI state implementation", "React reducer + context");
    await expect(page.getByRole("combobox", { name: "Zustand subscription strategy", exact: true })).toHaveCount(0);
    await expect(contract).not.toContainText("Atomic reads");
    await chooseRadixOption(page, "Shared UI state implementation", "Zustand v5");
    await expect(page.getByRole("combobox", { name: "Zustand subscription strategy", exact: true })).toContainText("Selected snapshots");
    await chooseRadixOption(page, "Zustand subscription strategy", "Atomic reads");

    await page.getByRole("button", { name: "Preview seed" }).click();
    const dialog = page.getByRole("dialog", { name: "Start with this structure" });
    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download design JSON" }).click();
    const download = await downloadPromise;
    const { config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
    const design = createActiveClientSeedDesign(repositoryConfig);
    expect(design.architecture.features.orders.decisions["ui-state-engine"]).toBe("zustand");
    expect(design.architecture.features.orders.decisions["ui-state-subscriptions"]).toBe("atomic");
    const reference = createReferenceArchitecture({ architecture: projectActiveClientSeedArchitecture(design), paths: design.paths, featureName: "orders" });
    expect(reference.decisionRecord.find(({ id }) => id === "ui-state-selectors"))
      .toMatchObject({ value: "directory", active: true });

    await dialog.getByRole("button", { name: "Close seed preview" }).click();
    await chooseRadixOption(page, "UI state binding", "Direct consumption");
    await chooseRadixOption(page, "UI state writes", "Direct API");
    await chooseRadixOption(page, "Shared UI state implementation", "React reducer + context");
    await expect(page.getByRole("combobox", { name: "Zustand subscription strategy", exact: true })).toHaveCount(0);
    await expect(contract).toContainText("React reducer + context");
    await expect(contract).not.toContainText("Atomic reads");
    await expect(page.getByRole("combobox", { name: "UI state binding" })).toContainText("Separate hooks");
    await expect(page.getByRole("combobox", { name: "UI state writes" })).toContainText("Through actions");
    await expect(page.getByRole("combobox", { name: "UI state selectors" })).toContainText("Selectors directory");

    await chooseRadixOption(page, "Shared UI state implementation", "Zustand v5");
    await expect(contract).toContainText("Zustand v5");
    await expect(contract).toContainText("Selected snapshots");
    await expect(page.getByRole("combobox", { name: "UI state selectors" })).toContainText("Selectors directory");
  });

  test("keeps hooks fixed and projects model, mapper, and formatter boundaries independently", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    await selectConfigurationCategory(page, "UI");
    await openModuleSettings(page, "React UI");
    await expect(page.getByRole("combobox", { name: "Presentation hooks placement" })).toHaveCount(0);
    await expect(page.getByLabel("Presentation hooks placement", { exact: true })).toContainText("UI hooks boundary");
    await chooseRadixOption(page, "Presentation model placement", "Model directory");
    const tree = page.getByRole("main", { name: "Repository explorer" });
    const modelPath = "client/src/features/orders/ui/model";
    await page.getByRole("textbox", { name: "Search structure" }).fill(`${modelPath}/view-model.ts`);
    await expect(inspectButton(tree, `${modelPath}/view-model.ts`)).toBeVisible();
    await expect(inspectButton(tree, "client/src/features/orders/ui/components/view-model.ts")).toHaveCount(0);
    await chooseRadixOption(page, "Presentation mapper placement", "Mapper directory");
    await chooseRadixOption(page, "Presentation formatter placement", "Formatter directory");
    await selectConfigurationCategory(page, "State");
    await setSwitchState(page, "Feature UI state", true);

    await tree.getByRole("button", { name: "Architecture contract", exact: true }).click();
    for (const path of [
      "client/src/features/orders/ui/hooks",
      "client/src/features/orders/ui/hooks/ui-state",
      "client/src/features/orders/ui/model",
      "client/src/features/orders/ui/model/mappers",
      "client/src/features/orders/ui/model/formatters",
      "client/src/features/orders/ui/state",
      "client/src/features/orders/ui/providers/ui-state",
    ]) {
      await page.getByRole("textbox", { name: "Search structure" }).fill(path);
      await expect(inspectButton(tree, path)).toBeVisible();
    }
    await tree.getByRole("button", { name: "Seed output", exact: true }).click();
    for (const path of [
      `${modelPath}/view-model.ts`,
      `${modelPath}/mappers/mappers.ts`,
      `${modelPath}/formatters/formatters.ts`,
    ]) {
      await page.getByRole("textbox", { name: "Search structure" }).fill(path);
      await expect(inspectButton(tree, path)).toBeVisible();
    }

    await selectRepositorySeed(page);
    await page.getByRole("checkbox", { name: "Include neutral starter files", exact: true }).uncheck();
    await page.getByRole("textbox", { name: "Search structure" }).fill(modelPath);
    await expect(inspectButton(tree, modelPath)).toHaveCount(0);
    await page.getByRole("checkbox", { name: "Include neutral starter files", exact: true }).check();
    await expect(inspectButton(tree, `${modelPath}/view-model.ts`)).toBeVisible();

    await selectClientScope(page);
    await selectConfigurationCategory(page, "UI");
    await chooseRadixOption(page, "Presentation model placement", "Beside components");
    await expect(page.getByRole("combobox", { name: "Presentation mapper placement" })).toContainText("Beside models");
    await expect(page.getByRole("combobox", { name: "Presentation formatter placement" })).toContainText("Beside models");
    await page.getByRole("textbox", { name: "Search structure" }).fill("view-model.ts");
    await expect(inspectButton(tree, "client/src/features/orders/ui/components/view-model.ts")).toBeVisible();
    await expect(inspectButton(tree, `${modelPath}/view-model.ts`)).toHaveCount(0);
    await page.getByRole("button", { name: "Preview seed" }).click();
    const dialog = page.getByRole("dialog", { name: "Start with this structure" });
    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download design JSON" }).click();
    const download = await downloadPromise;
    const { config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
    const design = createActiveClientSeedDesign(repositoryConfig);
    const reference = createReferenceArchitecture({ architecture: projectActiveClientSeedArchitecture(design), paths: design.paths, featureName: "orders" });
    expect(design.architecture.features.orders.decisions).toMatchObject({
      "ui-model": "colocated",
      "ui-model-mappers": "colocated",
      "ui-model-formatters": "colocated",
    });
    expect(reference.decisionRecord.find(({ id }) => id === "ui-hooks"))
      .toMatchObject({ value: "directory", active: true, source: "feature" });
    expect(design.architecture.extensions["ui-state"]).toBe(true);
  });

  test("exports local state policy independently of fixed hook location and shared state", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    await selectConfigurationCategory(page, "UI");
    await openModuleSettings(page, "React UI");
    const localState = page.getByRole("combobox", { name: "React local state policy", exact: true });
    await expect(localState).toContainText("Components only");
    await chooseRadixOption(page, "React local state policy", "Components + presentation hooks");
    await expect(page.getByRole("combobox", { name: "Presentation hooks placement" })).toHaveCount(0);
    await expect(page.getByLabel("Presentation hooks placement", { exact: true })).toContainText("UI hooks boundary");

    await selectConfigurationCategory(page, "State");
    await setSwitchState(page, "Feature UI state", true);
    await chooseRadixOption(page, "Shared UI state implementation", "React reducer + context");
    await expect(page.getByRole("combobox", { name: "Zustand subscription strategy", exact: true })).toHaveCount(0);
    await chooseRadixOption(page, "Shared UI state implementation", "Zustand v5");
    await expect(page.getByRole("combobox", { name: "Zustand subscription strategy", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Preview seed" }).click();
    const dialog = page.getByRole("dialog", { name: "Start with this structure" });
    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download design JSON" }).click();
    const download = await downloadPromise;
    const { config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
    const design = createActiveClientSeedDesign(repositoryConfig);
    const reference = createReferenceArchitecture({ architecture: projectActiveClientSeedArchitecture(design), paths: design.paths, featureName: "orders" });
    expect(design.architecture.features.orders.decisions).toMatchObject({
      "ui-local-state": "components-and-hooks",
      "ui-state-engine": "zustand",
    });
    expect(reference.decisionRecord.find(({ id }) => id === "ui-hooks"))
      .toMatchObject({ value: "directory", active: true, source: "feature" });
  });

  test("clears profiles and dependent cache settings in every feature when backend integration is disabled", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    await selectConfigurationCategory(page, "Backend");
    await chooseRadixOption(page, "Backend integration", "On");
    await chooseRadixOption(page, "Backend integration profile", "Advanced · v1");
    await selectConfigurationCategory(page, "State");
    await chooseRadixOption(page, "Server cache", "On");
    await chooseRadixOption(page, "Cache invalidation", "Application events");
    await selectConfigurationCategory(page, "Project");
    await configuration.getByRole("textbox", { name: "New feature name" }).fill("billing");
    await configuration.getByRole("button", { name: "Add feature", exact: true }).click();
    await selectConfigurationCategory(page, "Backend");
    await chooseRadixOption(page, "Backend integration profile", "Standard · v1");
    await chooseRadixOption(page, "Backend integration", "Off");
    await expect(page.locator(`[data-testid='projection-error']`)).toHaveCount(0);
    await expect(configuration.getByRole("combobox", { name: "Backend integration profile" })).toContainText("No profile");
    await selectConfigurationCategory(page, "State");
    await expect(configuration.getByRole("switch", { name: "Server cache", exact: true })).toHaveAttribute("aria-checked", "false");
    await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("orders");
    await selectConfigurationCategory(page, "Backend");
    await openModuleSettings(page, "Backend integration");
    await expect(configuration.getByRole("combobox", { name: "Backend integration profile" })).toContainText("No profile");
    await page.getByRole("button", { name: "Preview seed" }).click();
    const dialog = page.getByRole("dialog", { name: "Start with this structure" });
    for (const feature of ["orders", "billing"]) {
      await expect(dialog).not.toContainText(`client/src/features/${feature}/infrastructure/api`);
      await expect(dialog).not.toContainText(`client/src/features/${feature}/application/events`);
    }
    await expect(dialog.getByTestId("seed-command-preview")).not.toContainText('"preset":');
  });

  test("keeps repository global state controls separate from feature state controls", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    await selectConfigurationCategory(page, "Project");
    await configuration.getByRole("textbox", { name: "New feature name" }).fill("billing");
    await configuration.getByRole("button", { name: "Add feature", exact: true }).click();
    await selectConfigurationCategory(page, "State");

    const globalState = configuration.getByRole("region", { name: "Global state", exact: true });
    const applicationState = configuration.getByRole("region", { name: "Feature application state", exact: true });
    const uiState = configuration.getByRole("region", { name: "Feature UI state", exact: true });
    await expect(globalState).toBeVisible();
    await expect(applicationState).toBeVisible();
    await expect(uiState).toBeVisible();
    await expect(globalState).toContainText("Application · Off");
    await expect(applicationState).toContainText("billing · Off");

    await globalState.getByRole("switch", { name: "Global state", exact: true }).click();
    await openModuleSettings(page, "Global state");
    const globalStateSettings = configuration.getByRole("group", { name: "Global state", exact: true });
    await chooseRadixOption(page, "Global state implementation", "Zustand v5");
    await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("orders");
    await expect(globalStateSettings).toContainText("Zustand v5");
    await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("billing");
    await expect(globalStateSettings).toContainText("Zustand v5");
    await expect(applicationState).toContainText("billing · Off");
  });

  test("preserves starter choices across architecture variants without blocking the seed", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    await selectRepositorySeed(page);
    const starter = configuration.getByRole("checkbox", { name: "Include starter file client/src/features/orders/application/use-cases/use-cases.ts", exact: true });
    await starter.uncheck();

    await selectClientScope(page);
    await selectConfigurationCategory(page, "Application");
    await chooseRadixOption(page, "Use-case organization", "Read / write");
    await expect(page.locator(`[data-testid='projection-error']`)).toHaveCount(0);
    await page.getByRole("button", { name: "Preview seed" }).click();
    const dialog = page.getByRole("dialog", { name: "Start with this structure" });
    await expect(dialog.getByRole("radio", { name: "client/src/features/orders/application/read/queries.ts", exact: true })).toHaveCount(1);
    await expect(dialog).not.toContainText("client/src/features/orders/application/use-cases");
    await page.keyboard.press("Escape");

    await chooseRadixOption(page, "Use-case organization", "Use cases together");
    await selectRepositorySeed(page);
    await expect(starter).not.toBeChecked();
    await expect(page.getByRole("button", { name: "Preview seed" })).toBeEnabled();
    await page.getByRole("button", { name: "Preview seed" }).click();
    await expect(dialog).toContainText("client/src/features/orders/application/use-cases");
    await expect(dialog.getByRole("radio", { name: "client/src/features/orders/application/use-cases/use-cases.ts", exact: true })).toHaveCount(0);
  });

  test("shows checks from the selected boundary instead of every related policy", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    await selectConfigurationCategory(page, "Application");
    await setSwitchState(page, "Ports and adapters", true);
    const tree = page.getByRole("main", { name: "Repository explorer" });
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    for (const [path, present, absent] of [
      ["client/src/app/providers", "BOUNDARY-007", "BOUNDARY-001"],
      ["client/src/shared/domain", "BOUNDARY-022", "BOUNDARY-004"],
      ["client/src/features/orders/application/ports/operations-port.ts", "BOUNDARY-004", "BOUNDARY-003"],
      ["client/src/features/orders/composition/create-feature.ts", "BOUNDARY-021", "BOUNDARY-013"],
      ["client/src/features/orders/infrastructure/storage/storage.ts", "BOUNDARY-009", "BOUNDARY-004"],
    ]) {
      await page.getByRole("textbox", { name: "Search structure" }).fill(path);
      await inspectButton(tree, path).click();
      await inspector.getByRole("tab", { name: /^Checks/ }).click();
      const checks = inspector.getByRole("region", { name: "Automated checks" });
      await expect(checks).toContainText(present);
      await expect(checks).not.toContainText(absent);
      await expect(checks.getByRole("button", { name: /Control status for .*: Not run/ }).first()).toBeVisible();
    }
  });

  test("explains unavailable local choices and keeps reference checks unexecuted", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await inspector.getByRole("tab", { name: "Decisions", exact: true }).click();
    await inspector.getByText("Available choices", { exact: false }).click();
    const api = inspector.locator(`[data-testid='node-choice']`).filter({ has: page.getByRole("heading", { name: "API operations", exact: true }) });
    await expect(api).toContainText("Unavailable");
    await api.getByRole("button", { name: "Info: Operations together · API operations", exact: true }).click();
    const explanation = page.getByRole("dialog", { name: "Why is this choice unavailable?" });
    await expect(explanation).toContainText("Backend integration");
    await expect(explanation).toContainText("Currently: Off");
    await page.keyboard.press("Escape");
    const http = inspector.locator(`[data-testid='node-choice']`).filter({ has: page.getByRole("heading", { name: "HTTP client", exact: true }) }).last();
    await http.getByRole("button", { name: /Info:/ }).first().click();
    await expect(explanation).toContainText("entire repository");
    await page.keyboard.press("Escape");
    await inspector.getByRole("tab", { name: /^Checks/ }).click();
    const controls = inspector.getByRole("region", { name: "Automated checks" });
    const status = controls.getByRole("button", { name: /Control status for .*: Not run/ }).first();
    await status.hover();
    const tooltip = page.getByRole("tooltip");
    await expect(tooltip).toContainText("Configuration: enabled");
    await expect(tooltip).toContainText("availability unknown");
    await expect(tooltip).not.toContainText("Passed");
  });

  test("previews a local feature profile, explicit deviation, and seed arguments", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    await selectConfigurationCategory(page, "Backend");
    const backendRow = configuration.getByRole("region", { name: "Backend integration", exact: true });
    const backend = configuration.getByRole("group", { name: "Backend integration", exact: true });
    await openModuleSettings(page, "Backend integration");
    const profile = configuration.getByRole("combobox", { name: "Backend integration profile", exact: true });
    await expect(backendRow.getByRole("switch", { name: "Backend integration", exact: true })).toHaveAttribute("aria-checked", "false");
    await profile.click();
    await expect(page.getByRole("radio", { name: "Advanced · v1", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Info: Advanced · v1 · Backend integration profile", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(configuration).not.toContainText("Enable required extension:");

    await configuration.getByRole("region", { name: "Backend integration", exact: true }).getByRole("switch", { name: "Backend integration", exact: true }).click();
    await chooseRadixOption(page, "API contracts", "DTO boundary");
    await chooseRadixOption(page, "Backend integration profile", "Simple · v1");
    await expect(backend.getByRole("combobox", { name: "API operations" })).toHaveText("Operations together");
    await expect(backend.getByRole("combobox", { name: "API contracts" })).toHaveText("Colocated contracts");
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await inspector.getByRole("tab", { name: "Decisions", exact: true }).click();
    await inspector.getByText("Available choices", { exact: false }).click();
    const profileOptions = inspector.locator(`[data-testid='node-choice']`).filter({ has: page.getByRole("heading", { name: "Backend integration profile options", exact: true }) });
    await expect(profileOptions).toContainText("Simple · v1");
    await expect(profileOptions).toContainText("Keep flat API operations and colocate their transport contracts.");
    await expect(profileOptions).toContainText("API operations: Operations together");
    await chooseRadixOption(page, "API operations", "Read / write");
    await expect(backendRow.getByRole("switch", { name: "Backend integration", exact: true })).toHaveAttribute("aria-checked", "true");
    await selectConfigurationCategory(page, "Project");
    await openFeatureDetails(page);
    await configuration.getByRole("textbox", { name: "Feature name", exact: true }).fill(" orders ");
    await selectConfigurationCategory(page, "Backend");
    await openModuleSettings(page, "Backend integration");
    await expect(profile).toContainText("Simple · v1");

    await page.getByRole("button", { name: /Preview seed/ }).click();
    const dialog = page.getByRole("dialog", { name: "Start with this structure" });
    await expect(dialog.getByTestId("seed-command-preview")).toContainText('"apiVersion": "repoatlas.repository-design/v2"');
    await expect(dialog.getByTestId("seed-command-preview")).toContainText('"backend-integration": {');
    await expect(dialog.getByTestId("seed-command-preview")).toContainText('"preset": "simple"');
    await expect(dialog.getByTestId("seed-command-preview")).toContainText('"api-operations": "read-write"');
    await expect(dialog.getByTestId("seed-command-preview")).toContainText('"orders"');
    await dialog.getByText("Run from the terminal", { exact: true }).click();
    const commandText = await dialog.getByTestId("seed-command-preview").innerText();
    expect(commandText).toContain("repoatlas seed --design - --dry-run");
    expect(commandText.match(/"api-operations": "read-write"/g)).toHaveLength(1);
    await dialog.getByRole("button", { name: "Close seed preview" }).click();

    await selectConfigurationCategory(page, "Project");
    await openFeatureDetails(page);
    await configuration.getByRole("textbox", { name: "Feature name", exact: true }).fill("");
    await selectConfigurationCategory(page, "Backend");
    await openModuleSettings(page, "Backend integration");
    await expect(profile).toContainText("Simple · v1");
    await expect(backendRow.getByRole("switch", { name: "Backend integration", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: /Preview seed/ })).toBeDisabled();
    await selectConfigurationCategory(page, "Project");
    await openFeatureDetails(page);
    await configuration.getByRole("textbox", { name: "Feature name", exact: true }).fill("orders");
    await selectConfigurationCategory(page, "Backend");
    const backendSwitch = backendRow.getByRole("switch", { name: "Backend integration", exact: true });
    await expect(backendSwitch).toBeEnabled();
    await backendSwitch.click();
    await expect(backendSwitch).toHaveAttribute("aria-checked", "false");
    await openModuleSettings(page, "Backend integration");
    await expect(profile).toContainText("No profile");
    await expect(page.locator(`[data-testid='projection-error']`)).toHaveCount(0);
  });

  test("groups decisions by module and resolves dependent cross-module flows", async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    await selectConfigurationCategory(page, "Backend");
    const backendRow = configuration.getByRole("region", { name: "Backend integration", exact: true });
    const backend = configuration.getByRole("group", { name: "Backend integration", exact: true });
    const cacheRow = configuration.getByRole("region", { name: "Server cache", exact: true });
    const cache = configuration.getByRole("group", { name: "Server cache", exact: true });
    await expect(backendRow.getByRole("button", { name: "Configure Backend integration", exact: true })).toBeVisible();
    await expect(configuration.getByRole("combobox", { name: "API operations" })).toHaveCount(0);
    await expect(backendRow.locator(`svg[data-icon="network"]`).first()).toHaveAttribute("data-color", "violet");
    await selectConfigurationCategory(page, "State");
    await expect(cacheRow.getByRole("switch", { name: "Server cache", exact: true })).toBeDisabled();
    await cacheRow.getByRole("button", { name: "Info: Server cache capability", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Why is this choice unavailable?" })).toContainText("Enable Backend integration");
    await page.keyboard.press("Escape");

    await selectConfigurationCategory(page, "Backend");
    await chooseRadixOption(page, "Backend integration", "On");
    await openModuleSettings(page, "Backend integration");
    await expect(backend.getByRole("combobox", { name: "API operations" })).toBeVisible();
    await expect(backend.getByRole("combobox", { name: "API contracts" })).toBeVisible();
    await selectConfigurationCategory(page, "Application");
    await openModuleSettings(page, "Application");
    await expect(configuration.getByRole("combobox", { name: "Use-case organization", exact: true })).toBeVisible();
    await selectConfigurationCategory(page, "Backend");
    await chooseRadixOption(page, "API operations", "Read / write");
    await chooseRadixOption(page, "API contracts", "DTO boundary");
    await expect(backend.getByRole("combobox", { name: "API contracts" }).locator(`svg[data-icon="braces"]`)).toHaveCount(1);

    await selectConfigurationCategory(page, "State");
    await chooseRadixOption(page, "Server cache", "On");
    await chooseRadixOption(page, "Cache invalidation", "Application events");
    const impacts = cache.getByRole("list", { name: "Modules affected by Cache invalidation" });
    await expect(impacts.getByRole("listitem")).toHaveCount(2);
    await expect(impacts).toContainText("Application");
    await expect(impacts).toContainText("Composition");
    await expect(cache.locator(`svg[data-icon="layers"]`).first()).toHaveAttribute("data-color", "teal");

    const tree = page.getByRole("main", { name: "Repository explorer" });
    const invalidation = "client/src/features/orders/infrastructure/api/cache/invalidation";
    await page.getByRole("textbox", { name: "Search structure" }).fill(invalidation);
    await inspectButton(tree, invalidation).click();
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await inspector.getByText("How this connects", { exact: false }).click();
    await expect(inspector.locator(`[data-testid='architecture-flow']`).filter({ hasText: "Composition" })).toContainText("Application");
    await expect(inspector.locator(`[data-testid='architecture-flow']`).filter({ hasText: "Composition" })).toContainText("Server cache");
    await inspector.getByRole("tab", { name: /^Checks/ }).click();
    await expect(inspector.getByRole("region", { name: "Automated checks" })).toBeVisible();
    await expect(inspector.getByRole("region", { name: "Human review" })).toBeVisible();
    await inspector.getByText("Event-driven cache invalidation", { exact: true }).click();
    await expect(inspector).toContainText("Check that composition subscribes to the correct events");
    await capturePage(page, testInfo, "module-composition");

    await selectConfigurationCategory(page, "Backend");
    await chooseRadixOption(page, "Backend integration", "Off");
    await expect(backend.getByRole("combobox", { name: "API contracts" })).toHaveCount(0);
    await selectConfigurationCategory(page, "State");
    await expect(cacheRow.getByRole("switch", { name: "Server cache", exact: true })).toBeDisabled();
    await expect(cache.getByRole("combobox", { name: "Cache invalidation" })).toHaveCount(0);
    await expect(inspector.locator(`[data-testid='architecture-flow']`)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("keeps configuration, tree, and inspector in their desktop regions", async ({
    page,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(STRUCTURE_URL);

    const configuration = page.getByRole("complementary", {
      name: "Configuration",
    });
    const explorer = page.getByRole("main", { name: "Repository explorer" });
    const inspector = page.getByRole("complementary", { name: "Inspector" });

    await expect(configuration).toBeVisible();
    await expect(explorer).toBeVisible();
    await expect(inspector).toBeVisible();
    await expect(configuration).toContainText("v3");
    await expect(configuration.getByRole("tab", { name: "Project", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(inspector.getByRole("tab", { name: "Overview", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(inspector.getByText("What belongs here", { exact: true })).toBeVisible();
    await expect(configuration.getByRole("heading", { name: "Use-case organization", exact: true })).toHaveCount(0);
    await inspector.getByRole("tab", { name: "Decisions", exact: true }).click();
    await selectConfigurationCategory(page, "Application");
    await expect(configuration.getByRole("button", { name: "Configure Application", exact: true })).toBeVisible();
    await openModuleSettings(page, "Application");
    await expect(configuration.getByRole("combobox", { name: "Use-case organization", exact: true })).toBeVisible();
    await expect(inspector).toContainText("Feature override");
    await selectConfigurationCategory(page, "Project");
    await inspector.getByRole("tab", { name: "Overview", exact: true }).click();
    await expect(explorer.getByRole("heading", { name: "Repository structure", level: 1 })).toBeVisible();

    const [configurationBox, explorerBox, inspectorBox] = await Promise.all([
      configuration.boundingBox(),
      explorer.boundingBox(),
      inspector.boundingBox(),
    ]);
    if (!configurationBox || !explorerBox || !inspectorBox) throw new Error("Desktop panels must have visible bounds");
    expect(configurationBox.x).toBeLessThan(explorerBox.x);
    expect(explorerBox.x).toBeLessThan(inspectorBox.x);

    await expect(page.getByRole("link", { name: "Structure", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Rules", exact: true })).toBeVisible();
    await capturePage(page, testInfo, "structure-desktop");
    expect(pageErrors).toEqual([]);
  });

  for (const viewport of [{ width: 1440, height: 1000 }, { width: 1280, height: 800 }]) {
    test(`previews rules in place with keyboard access at ${viewport.width}px`, async ({ page }, testInfo) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize(viewport);
      await page.goto(STRUCTURE_URL);
      const inspector = page.getByRole("complementary", { name: "Inspector" });
      const explorer = page.getByRole("main", { name: "Repository explorer" });
      const initialPath = await inspector.locator(`[data-testid='node-path']`).innerText();
      await expect(inspector.getByText("READING THE TREE", { exact: true })).toHaveCount(0);
      await expect(inspector.getByText("STATE OWNERSHIP", { exact: true })).toHaveCount(0);
      await capturePage(page, testInfo, "inspector-overview");

      const checks = inspector.getByRole("tab", { name: /^Checks/ });
      await inspector.getByRole("tab", { name: "Overview", exact: true }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(checks).toHaveAttribute("aria-selected", "true");
      expect(await inspector.locator(`[role="tabpanel"][hidden]`).evaluateAll((panels) => panels.every((panel) => panel.getBoundingClientRect().height === 0))).toBe(true);
      const ruleButtons = inspector.getByRole("button", { name: /^Read / });
      const names = await ruleButtons.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
      expect(new Set(names).size).toBe(names.length);
      const trigger = inspector.getByRole("button", { name: /^Read STRUCTURE-006:/ });
      const whyRule = inspector.getByRole("button", { name: "Why STRUCTURE-006 applies" });
      await expect(whyRule).toBeDisabled();
      await inspector.getByTestId("rule-inspection-trigger").filter({ has: page.getByRole("button", { name: "Why STRUCTURE-006 applies" }) }).hover();
      await expect(page.getByRole("tooltip")).toContainText(/reference/i);
      await capturePage(page, testInfo, "rule-tooltip");
      await trigger.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: /^STRUCTURE-006/ });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText("Why this rule exists", { exact: true })).toBeVisible();
      await expect(dialog.getByText("Suggested fix", { exact: true })).toBeVisible();
      const message = dialog.getByText("Executable children of a closed architecture node must belong to declared responsibilities.", { exact: true });
      await expect(message).toBeVisible();
      await expect(dialog.getByText("Undeclared executable children have no resolved owner in a closed structural boundary.", { exact: true })).toBeVisible();
      await expect(dialog.getByTestId("rule-identity-icon").first()).toHaveAttribute("data-color", "blue");
      await expect(page).toHaveURL(/structure$/);
      await capturePage(page, testInfo, "rule-dialog-overview");
      const box = await dialog.boundingBox();
      if (!box) throw new Error("Rule dialog must have visible bounds");
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      await dialog.getByRole("tab", { name: "Configuration", exact: true }).click();
      await expect(dialog).toContainText("rules.STRUCTURE-006");
      expect(await dialog.boundingBox()).toEqual(box);
      await expect(message).toBeVisible();
      const scrollViewport = dialog.getByRole("tabpanel").locator(`[data-radix-scroll-area-viewport]`);
      expect(await scrollViewport.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
      await scrollViewport.evaluate((element) => { element.scrollTop = element.scrollHeight; });
      await expect(message).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Done", exact: true })).toBeInViewport();
      expect(await dialog.boundingBox()).toEqual(box);
      await capturePage(page, testInfo, "rule-dialog-configuration");
      await dialog.getByRole("tab", { name: "Technical details", exact: true }).click();
      await expect(dialog.getByText("Certainty", { exact: true })).toBeVisible();
      await expect(dialog.getByText("Diagnostic message template", { exact: true })).toBeVisible();
      await expect(dialog.locator(`pre`)).toContainText("STRUCTURE-006: Executable children of a closed architecture node must belong to declared responsibilities.");
      await expect(message).toBeVisible();
      expect(await dialog.boundingBox()).toEqual(box);
      await capturePage(page, testInfo, "rule-dialog-technical");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(checks).toHaveAttribute("aria-selected", "true");
      await expect(inspector.getByTestId("node-path")).toHaveText(initialPath);

      const anotherRule = inspector.getByRole("button", { name: /^Read BOUNDARY-001:/ });
      await anotherRule.click();
      const secondDialog = page.getByRole("dialog", { name: /^BOUNDARY-001/ });
      await expect(secondDialog.getByRole("tab", { name: "Overview", exact: true })).toHaveAttribute("aria-selected", "true");
      await expect(secondDialog.getByTestId("rule-identity-icon").first()).toHaveAttribute("data-color", "orange");
      await secondDialog.getByRole("button", { name: "Close rule details" }).click();
      await expect(anotherRule).toBeFocused();

      await page.getByRole("button", { name: "Tree guide", exact: true }).click();
      const guide = page.getByRole("dialog", { name: "How to read this tree" });
      await expect(guide.getByText("Where should state live?", { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: "Tree guide", exact: true })).toBeFocused();

      await inspectButton(explorer, "client/src").click();
      await expect(checks).toHaveAttribute("aria-selected", "true");
      await inspector.getByRole("tab", { name: "Decisions", exact: true }).click();
      await expect(inspector).toContainText("No configurable choices directly affect this location.");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(errors).toEqual([]);
    });
  }

  test("updates the tree, supports search and expansion, and validates seed input", async ({
    page,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(STRUCTURE_URL);
    await selectConfigurationCategory(page, "Project");
    await page.getByRole("button", { name: "Preview seed" }).click();
    const initialSeedDialog = page.getByRole("dialog", { name: "Start with this structure" });
    await expect(initialSeedDialog.getByRole("radio", { name: "client/src/features/orders/infrastructure/api/gateway.ts", exact: true })).toHaveCount(0);
    await expect(initialSeedDialog.getByRole("radio", { name: "client/src/app/main.ts", exact: true })).toHaveCount(1);
    await page.keyboard.press("Escape");

    await openFeatureDetails(page, "orders");
    const featureName = page.getByRole("textbox", { name: "Feature name", exact: true });
    await featureName.fill("billing");
    await selectConfigurationCategory(page, "Backend");
    await chooseRadixOption(page, "Backend integration", "On");
    await chooseRadixOption(page, "API operations", "Read / write");
    await chooseRadixOption(page, "API contracts", "DTO boundary");

    const tree = page.getByRole("main", { name: "Repository explorer" });
    await expect(inspectButton(tree, "client/src/app/routes")).toBeHidden();
    await tree.getByRole("button", { name: "Expand client/src/app", exact: true }).click();
    await expect(tree.getByRole("button", { name: "Collapse client/src/app", exact: true })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(inspectButton(tree, "client/src/app/routes")).toBeVisible();
    await expandPathIfNeeded(tree, "client/src");
    await expandPathIfNeeded(tree, "client/src/features");
    await expect(inspectButton(tree, "client/src/features/billing")).toBeVisible();
    await expandPathIfNeeded(tree, "client/src/features/billing");
    await expandPathIfNeeded(tree, "client/src/features/billing/infrastructure");
    await expect(
      inspectButton(tree, "client/src/features/billing/infrastructure/api"),
    ).toBeVisible();
    await inspectButton(tree, "client/src/features/billing/infrastructure/api").click();
    await expect(page.getByRole("complementary", { name: "Inspector" })).toContainText(
      "client/src/features/billing/infrastructure/api",
    );

    const search = page.getByRole("textbox", { name: "Search structure" });
    await search.fill("client/src/features/billing/infrastructure/api/dto");
    await expect(
      inspectButton(tree, "client/src/features/billing/infrastructure/api/dto"),
    ).toBeVisible();
    await inspectButton(tree, "client/src/features/billing/infrastructure/api/dto").click();
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await inspector.getByRole("tab", { name: "Decisions", exact: true }).click();
    await inspector.getByText("Why this location exists", { exact: true }).click();
    await expect(inspector).toContainText("API contracts: DTO boundary");
    await capturePage(page, testInfo, "inspector-decisions");
    await search.clear();

    await page.getByRole("button", { name: "Preview seed" }).click();
    const seedDialog = page.getByRole("dialog", { name: "Start with this structure" });
    await expect(seedDialog).toBeVisible();
    await expect(seedDialog).toContainText('"apiVersion": "repoatlas.repository-design/v2"');
    await expect(seedDialog).toContainText('"billing"');
    await expect(seedDialog).toContainText('"backend-integration": true');
    await expect(seedDialog).toContainText('"api-contracts": "dto"');
    await expect(seedDialog.getByRole("heading", { name: "Generated files" })).toBeVisible();
    await expect(seedDialog).toContainText("client/src/features/billing/infrastructure/api");
    await expect(seedDialog.getByLabel("Files in workspace")).toHaveValue("client");
    await expect(seedDialog.getByRole("radio", { name: "client/src/app/main.ts", exact: true })).toHaveCount(1);
    await expect(seedDialog.getByRole("button", { name: "Download design JSON" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(seedDialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Preview seed" })).toBeFocused();

    await selectConfigurationCategory(page, "Project");
    await openFeatureDetails(page, "billing");
    await featureName.fill("../escape");
    await expect(featureName).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("button", { name: "Preview seed" })).toBeDisabled();
    await expect(page.locator(`#feature-error`)).toContainText("Start with a letter");

    await featureName.fill("billing");
    await page.getByRole("button", { name: "Expand all" }).click();
    await expect(page.getByRole("button", { name: "Collapse all" })).toBeVisible();
    await page.getByRole("button", { name: "Collapse all" }).click();
    await capturePage(page, testInfo, "structure-desktop-interactions");
    expect(pageErrors).toEqual([]);
  });
  test("projects isolated feature profiles, optional areas, roots and examples into a complete export", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    await selectConfigurationCategory(page, "Backend");
    await configuration.getByRole("region", { name: "Backend integration", exact: true }).getByRole("switch", { name: "Backend integration", exact: true }).click();
    await chooseRadixOption(page, "Backend integration profile", "Simple · v1");

    await selectConfigurationCategory(page, "Project");
    await configuration.getByRole("textbox", { name: "New feature name" }).fill("billing");
    await configuration.getByRole("button", { name: "Add feature" }).click();
    await selectConfigurationCategory(page, "Backend");
    await chooseRadixOption(page, "Backend integration profile", "Advanced · v1");
    await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("orders");
    await openModuleSettings(page, "Backend integration");
    await expect(configuration.getByRole("combobox", { name: "Backend integration profile" })).toContainText("Simple · v1");
    await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("billing");
    await expect(configuration.getByRole("combobox", { name: "Backend integration profile" })).toContainText("Advanced · v1");

    await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("orders");
    await selectRepositorySeed(page);
    await expect(configuration.getByRole("checkbox", { name: "Include starter client/src/assets", exact: true })).toBeChecked();
    await page.getByRole("button", { name: "Add application or package", exact: true }).click();
    const addOwner = page.getByRole("dialog", { name: "Add application or package", exact: true });
    await expect(addOwner).toBeVisible();
    await page.getByRole("textbox", { name: "New owner ID", exact: true }).fill("shared-utils");
    await page.getByRole("radio", { name: "Package", exact: true }).check();
    await page.getByLabel("Package responsibility", { exact: true }).selectOption("pure");
    await addOwner.getByRole("button", { name: "Add", exact: true }).click();
    await expect(addOwner).toHaveCount(0);
    await configuration.getByLabel("Active owner", { exact: true }).selectOption("client");
    await selectConfigurationCategory(page, "Backend");
    await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("billing");
    await selectRepositorySeed(page);
    await configuration.getByRole("combobox", { name: "Seed target feature", exact: true }).selectOption("billing");
    await configuration.getByRole("checkbox", { name: "Include inventory reservation example for billing" }).check();
    await configuration.getByRole("combobox", { name: "Seed target feature", exact: true }).selectOption("orders");
    const storageStarter = configuration.getByRole("checkbox", { name: "Include starter file client/src/features/orders/infrastructure/storage/storage.ts", exact: true });
    await expect(storageStarter).toBeChecked();
    await storageStarter.uncheck();
    await configuration.getByRole("combobox", { name: "Seed target feature", exact: true }).selectOption("billing");

    await page.getByRole("button", { name: "Preview seed" }).click();
    const dialog = page.getByRole("dialog", { name: "Start with this structure" });
    await dialog.getByText("Run from the terminal", { exact: true }).click();
    const command = await dialog.getByTestId("seed-command-preview").innerText();
    expect(command).toContain("repoatlas seed --design - --dry-run");
    await expect(dialog).toContainText("client/src/features/orders");
    await expect(dialog).toContainText("client/src/features/billing");
    await expect(dialog.getByRole("radio", { name: "client/src/features/orders/infrastructure/storage/storage.ts", exact: true })).toHaveCount(0);
    await expect(dialog).toContainText("_reserve-stock.example.ts");
    await dialog.getByLabel("Files in workspace").selectOption("@root");
    await dialog.getByLabel("Filter generated files", { exact: true }).fill(".repoatlas/config.yaml");
    await expect(dialog.getByRole("radio", { name: ".repoatlas/config.yaml", exact: true })).toBeChecked();
    await expect(dialog.getByTestId("seed-content-preview")).toContainText('"catalogVersion"');

    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download design JSON" }).click();
    const download = await downloadPromise;
    const { config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
    const design = createActiveClientSeedDesign(repositoryConfig);
    expect(Object.keys(design.architecture.features)).toEqual(["billing", "orders"]);
    expect(design.applications.client).toMatchObject({ kind: "react-client", root: "client", testing: { runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "v8" } });
    expect(design.selection.excluded).toContainEqual({ nodeId: "feature.storage-file", owner: "orders" });
    expect(design.selection.examples).toContainEqual({ id: "inventory-reservation", owner: "billing" });
    expect(repositoryConfig.packages["shared-utils"]).toMatchObject({ contract: { kind: "pure" } });
    expect(repositoryConfig.workspaces[repositoryConfig.packages["shared-utils"].workspaceId].root).toMatch(/^packages\//);
    expect(design.paths.packages).toBeNull();
    expect(design.paths.tests).toBe("client/tests");
    expect(design.architecture.features.orders.presets?.["backend-integration"]?.preset).toBe("simple");
    expect(design.architecture.features.billing.presets?.["backend-integration"]?.preset).toBe("advanced");
  });

  test("keeps the last valid projection visible and explains invalid names and repository-wide choices", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    await selectConfigurationCategory(page, "Project");
    await openFeatureDetails(page);
    const featureName = configuration.getByRole("textbox", { name: "Feature name", exact: true });
    await selectConfigurationCategory(page, "Backend");
    await configuration.getByRole("region", { name: "Backend integration", exact: true }).getByRole("switch", { name: "Backend integration", exact: true }).click();
    await chooseRadixOption(page, "Backend integration profile", "Simple · v1");

    await selectConfigurationCategory(page, "Project");
    await openFeatureDetails(page);
    await featureName.fill("constructor");
    await expect(page.locator(`[data-testid='projection-error']`)).toContainText("reserved");
    await expect(page.getByRole("button", { name: "Preview seed" })).toBeDisabled();
    await expect(page.getByRole("main", { name: "Repository explorer" })).toContainText("orders/");
    await featureName.fill("orders");
    await expect(page.locator(`[data-testid='projection-error']`)).toHaveCount(0);
    await featureName.fill("__proto__");
    await expect(page.locator(`[data-testid='projection-error']`)).toContainText("reserved");
    await expect(page.getByRole("button", { name: "Preview seed" })).toBeDisabled();
    await featureName.fill("orders");
    await expect(page.locator(`[data-testid='projection-error']`)).toHaveCount(0);
    await selectConfigurationCategory(page, "Backend");
    await openModuleSettings(page, "Backend integration");
    await expect(configuration.getByRole("combobox", { name: "Backend integration profile" })).toContainText("Simple · v1");
    await page.getByRole("button", { name: "Preview seed" }).click();
    const recoveredDesign = page.getByRole("dialog", { name: "Start with this structure" }).getByTestId("seed-command-preview");
    await expect(recoveredDesign).toContainText('"preset": "simple"');
    await page.keyboard.press("Escape");
    await chooseRadixOption(page, "Backend integration profile", "No profile");
    const backend = configuration.getByRole("region", { name: "Backend integration", exact: true }).getByRole("switch", { name: "Backend integration", exact: true });
    await backend.click();
    await selectConfigurationCategory(page, "Project");

    await expect(configuration.getByRole("checkbox", { name: /shared\/http/i })).toHaveCount(0);
    await selectConfigurationCategory(page, "Backend");
    await backend.click();
    await openModuleSettings(page, "HTTP transport");
    const httpClient = page.getByRole("combobox", { name: "HTTP client" });
    await expect(httpClient).toBeVisible();
    await httpClient.click();
    await expect(page.getByRole("radio", { name: "Shared transport" })).toBeEnabled();
    await page.getByRole("radio", { name: "Feature-owned transport" }).click();
    await expect(httpClient).toContainText("Feature-owned transport");
    await expect(configuration.locator(`[data-decision-id="http-client"]`)).toContainText("repository: repository");
    await expect(configuration.getByText("Current choice is unavailable", { exact: false })).toHaveCount(0);
    await selectConfigurationCategory(page, "Project");
    await expect(page.locator(`[data-testid='projection-error']`)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Preview seed" })).toBeEnabled();
    await page.getByRole("button", { name: "Preview seed" }).click();
    await expect(page.getByRole("dialog", { name: "Start with this structure" })).toBeVisible();
  });

  test("shows the fixed React platform and exports it with the full design", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    await selectConfigurationCategory(page, "Project");
    await expect(configuration).toContainText("React + Vite + TypeScript");

    await openFeatureDetails(page);
    await configuration.getByRole("textbox", { name: "Feature name", exact: true }).fill("constructor");
    await expect(page.getByRole("button", { name: "Preview seed" })).toBeDisabled();
    await configuration.getByRole("textbox", { name: "Feature name", exact: true }).fill("orders");
    await expect(page.locator(`[data-testid='projection-error']`)).toHaveCount(0);
    await page.getByRole("button", { name: "Preview seed" }).click();
    const dialog = page.getByRole("dialog", { name: "Start with this structure" });
    await dialog.getByText("After generating the seed", { exact: true }).click();
    await expect(dialog.getByRole("list", { name: "Next project commands" })).toContainText("npm install");
    await expect(dialog).toContainText("npx playwright install chromium");
    await expect(dialog.getByRole("list", { name: "Next project commands" })).toContainText("npm run dev --workspace @repoatlas/client");
    await expect(dialog).toContainText("npm test");
    await expect(dialog).toContainText("npm run build");
    await expect(dialog.getByRole("list", { name: "Next project commands" })).toContainText("npm run check --workspace @repoatlas/client");
    await expect(dialog.getByRole("button", { name: "Open in Operations" })).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download design JSON" }).click();
    const download = await downloadPromise;
    const { document, config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
    expect(document.config.architectureVersion).toBe(2);
    expect(document.config.applications.client.profile.id).toBe("react-client");
    expect(ownerArchitectureEntries(document.config.applications.client, "features")).toHaveProperty("orders");
    const design = createActiveClientSeedDesign(repositoryConfig);
    await dialog.getByText("Run from the terminal", { exact: true }).click();
    const command = await dialog.getByTestId("seed-command-preview").innerText();
    const commandDesign = command.split("\n").slice(1, -1).join("\n");
    expect(JSON.parse(commandDesign)).toEqual(document);
    expect(design.apiVersion).toBe("repoatlas.seed-design/v2");
    expect(Object.keys(design.architecture.features)).toEqual(["orders"]);
    expect(design.architecture.blueprint).toBe("feature-layered");

    await page.keyboard.press("Escape");
    await configuration.getByRole("button", { name: "Reset configuration", exact: true }).click();
    await expect(configuration).toContainText("React + Vite + TypeScript");
  });

  test("exports optional TanStack Query integration from the shared catalog", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    await selectConfigurationCategory(page, "Backend");
    await chooseRadixOption(page, "Backend integration", "On");
    await selectConfigurationCategory(page, "State");
    await setSwitchState(page, "Feature application state", false);
    await chooseRadixOption(page, "Server cache", "On");
    await chooseRadixOption(page, "Server cache library", "TanStack Query v5");
    await expect(page.locator(`[data-testid='projection-error']`)).toHaveCount(0);
    await page.getByRole("button", { name: "Preview seed" }).click();
    const dialog = page.getByRole("dialog", { name: "Start with this structure" });
    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download design JSON" }).click();
    const download = await downloadPromise;
    const { config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
    const design = createActiveClientSeedDesign(repositoryConfig);
    expect(design.apiVersion).toBe("repoatlas.seed-design/v2");
    expect(design.architecture.features.orders.decisions["server-cache-library"]).toBe("tanstack-query");
    expect(design.architecture.extensions["client-state"]).not.toBe(true);
    expect(design.selection.examples).toEqual([]);
    await page.keyboard.press("Escape");
    await selectConfigurationCategory(page, "State");
    await chooseRadixOption(page, "Server cache", "Off");
    await expect(configuration.getByRole("combobox", { name: "Server cache library" })).toHaveCount(0);
    await expect(page.locator(`[data-testid='projection-error']`)).toHaveCount(0);
  });

  test("keeps the Query example optional and validates its integration requirements", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    await selectRepositorySeed(page);
    const example = configuration.getByRole("checkbox", { name: "Include Orders API example for orders" });
    await expect(example).toBeDisabled();
    await selectClientScope(page);
    await selectConfigurationCategory(page, "Project");
    await selectConfigurationCategory(page, "Backend");
    await chooseRadixOption(page, "Backend integration", "On");
    await selectConfigurationCategory(page, "State");
    await chooseRadixOption(page, "Server cache", "On");
    await chooseRadixOption(page, "Server cache library", "TanStack Query v5");
    await selectRepositorySeed(page);
    await expect(example).toBeEnabled();
    await expect(example).not.toBeChecked();
    await example.check();
    await page.getByRole("button", { name: "Preview seed" }).click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("dialog").getByRole("button", { name: "Download design JSON" }).click();
    const download = await downloadPromise;
    const { config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
    const design = createActiveClientSeedDesign(repositoryConfig);
    expect(design.selection.examples).toEqual([{ id: "tanstack-query-orders", owner: "orders" }]);
    await page.keyboard.press("Escape");
    await selectRepositorySeed(page);
    await example.uncheck();
    await expect(page.locator(`[data-testid='projection-error']`)).toHaveCount(0);
    await expect(example).toBeEnabled();
    await expect(example).not.toBeChecked();
  });

  test("category tabs support keyboard navigation, retain choices, and expose only module settings", async ({ page }) => {
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    const tabs = configuration.getByRole("tablist", { name: "Configuration categories" });
    const project = tabs.getByRole("tab", { name: "Project", exact: true });
    await expect(project).toHaveAttribute("aria-selected", "true");
    await expect(configuration.getByRole("combobox", { name: "Active feature", exact: true })).toHaveCount(0);
    await expect(configuration.getByRole("button", { name: "Reset configuration", exact: true })).toBeVisible();
    await expect(configuration.getByRole("checkbox", { name: /optional src\//i })).toHaveCount(0);
    await expect(configuration.getByRole("checkbox", { name: /ports|use-cases|infrastructure/i })).toHaveCount(0);
    await expect(configuration.getByRole("heading", { name: /ports|use-cases|infrastructure/i })).toHaveCount(0);

    await selectConfigurationCategory(page, "Application");
    await expect(configuration.getByRole("combobox", { name: "Active feature", exact: true })).toBeVisible();
    await expect(configuration.getByRole("button", { name: "Configure Application", exact: true })).toBeVisible();
    await expect(configuration.getByRole("combobox", { name: "Use-case organization", exact: true })).toHaveCount(0);
    await openModuleSettings(page, "Application");
    await expect(configuration.getByRole("combobox", { name: "Use-case organization", exact: true })).toBeVisible();
    await selectRepositorySeed(page);
    await expect(configuration.getByRole("checkbox", { name: "Include neutral starter files", exact: true })).toBeVisible();
    await expect(configuration.getByRole("checkbox", { name: /^Include starter file / })).not.toHaveCount(0);

    await selectClientScope(page);
    await selectConfigurationCategory(page, "Project");
    await project.focus();
    await page.keyboard.press("ArrowDown");
    const application = tabs.getByRole("tab", { name: "Application", exact: true });
    await expect(application).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    const backendTab = tabs.getByRole("tab", { name: "Backend", exact: true });
    await expect(backendTab).toHaveAttribute("aria-selected", "true");
    await chooseRadixOption(page, "Backend integration", "On");
    await selectConfigurationCategory(page, "State");
    await expect(configuration.getByRole("region", { name: "Server cache", exact: true })).toBeVisible();
    await selectConfigurationCategory(page, "Backend");
    await expect(configuration.getByRole("switch", { name: "Backend integration", exact: true })).toHaveAttribute("aria-checked", "true");
    await openModuleSettings(page, "Backend integration");
    await expect(configuration.getByRole("combobox", { name: "API operations", exact: true })).toBeVisible();
    await expect(configuration.getByRole("group", { name: "Server cache", exact: true })).toHaveCount(0);
    await selectConfigurationCategory(page, "UI");
    await expect(configuration.getByRole("region", { name: "React UI", exact: true })).toBeVisible();
    await expect(configuration.getByRole("group", { name: "Backend integration", exact: true })).toHaveCount(0);
  });
});

test.describe("rule catalog", () => {
  test("shows the complete catalog and category lists with distinct category colors", async ({ page }) => {
    await page.goto(RULES_URL);

    const catalog = page.getByRole("list", { name: "Rules catalog" });
    const cards = catalog.getByRole("listitem");
    const categories = page.getByRole("navigation", { name: "Filter rules by category" });
    const allCategories = categories.getByRole("button", { name: /All categories/ });
    const total = Number(await allCategories.getByTestId("registry-category-count").innerText());
    expect(total).toBe(REGISTRY_RULE_COUNT);
    expect(total).toBeGreaterThan(25);
    await expect(cards).toHaveCount(total);
    await expect(page.getByRole("button", { name: /^(Previous|Next)$/ })).toHaveCount(0);

    const colors = await catalog.getByTestId("registry-category-badge").evaluateAll((badges) =>
      [...new Map(badges.map((badge) => [badge.textContent, getComputedStyle(badge).color])).values()],
    );
    expect(new Set(colors).size).toBe(await categories.getByRole("button").count() - 1);

    const categoryButtons = categories.locator(":scope > div > button");
    for (let index = 0; index < await categoryButtons.count(); index += 1) {
      const category = categoryButtons.nth(index);
      const count = Number(await category.getByTestId("registry-category-count").innerText());
      await category.click();
      await expect(cards).toHaveCount(count);
      await cards.first().getByRole("button").click();
      const color = await cards.first().getByTestId("registry-category-badge").evaluate((badge) => getComputedStyle(badge).color);
      await expect(page.getByRole("complementary", { name: "Inspector" }).getByTestId("registry-category-badge")).toHaveCSS("color", color);
    }

    await allCategories.click();
    await expect(cards).toHaveCount(total);
    await cards.last().getByRole("button").click();
    await expect(page.getByRole("complementary", { name: "Inspector" })).toContainText(
      await cards.last().getByTestId("registry-rule-code").innerText(),
    );
  });

  test("filters and selects rules, supports deep links, and keeps navigation separate", async ({
    page,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(RULES_URL);

    const catalog = page.getByRole("main", { name: "Rule catalog" });
    const filters = page.getByRole("complementary", { name: "Filters" });
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await expect(catalog).toBeVisible();
    await expect(filters).toBeVisible();
    await expect(inspector).toBeVisible();

    const search = page.getByRole("searchbox", { name: /search rules/i });
    await search.fill("BOUNDARY-007");
    await expect(catalog.getByText("BOUNDARY-007", { exact: true }).first()).toBeVisible();

    const categories = filters.getByRole("navigation", {
      name: "Filter rules by category",
    });
    const categoryButton = categories.getByRole("button").nth(1);
    await categoryButton.click();
    await expect(categoryButton).toHaveAttribute("aria-pressed", "true");

    await filters.getByRole("button", { name: "Reset filters" }).click();
    await expect(search).toHaveValue("");
    await expect(categories.getByRole("button", { name: /All categories/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await catalog.getByRole("button", { name: /BOUNDARY-007/ }).click();
    await expect(inspector).toContainText("BOUNDARY-007");

    await page.goto(`${RULES_URL}?rule=BOUNDARY-007`);
    await expect(page.getByRole("complementary", { name: "Inspector" })).toContainText(
      "BOUNDARY-007",
    );
    await expect(page.getByRole("link", { name: "Rules" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Structure" })).toBeVisible();
    await capturePage(page, testInfo, "rules-desktop");
    expect(pageErrors).toEqual([]);
  });
});
