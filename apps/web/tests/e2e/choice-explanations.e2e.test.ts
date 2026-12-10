/*
 * @scenario-id web-choice-explanations
 * @targets application:web
 * @scenario shows folder responsibilities and changes action layout independently of selectors
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect shows folder responsibilities and changes action layout independently of selectors
 */

import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

import { selectRepositorySeedSettings, setSwitchState } from "./helpers.js";

async function category(page: Page, name: string): Promise<void> {
  await page.getByRole("tablist", { name: "Configuration categories" }).getByRole("tab", { name, exact: true }).click();
}

async function openSettings(page: Page, categoryName: string, module: string) {
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  const tab = configuration.getByRole("tab", { name: categoryName, exact: true });
  if (await tab.getAttribute("aria-selected") !== "true") await tab.click();
  const settings = configuration.getByRole("complementary", { name: `${module} settings`, exact: true });
  if (!await settings.count()) await configuration.getByRole("button", { name: `Configure ${module}`, exact: true }).click();
  return settings;
}

test("shows folder responsibilities and changes action layout independently of selectors", async ({ page }, testInfo) => {
  await page.goto("/structure");
  await category(page, "State");
  await setSwitchState(page, "Feature UI state", true);
  const state = await openSettings(page, "State", "Feature UI state");
  await state.getByRole("combobox", { name: "UI state actions", exact: true }).click();
  await page.getByRole("radiogroup", { name: "UI state actions", exact: true }).getByRole("radio", { name: "Beside state", exact: true }).click();
  await state.getByRole("combobox", { name: "UI state selectors", exact: true }).click();
  await page.getByRole("radiogroup", { name: "UI state selectors", exact: true }).getByRole("radio", { name: "Beside state", exact: true }).click();
  const actions = state.getByRole("combobox", { name: "UI state actions", exact: true });
  const selectors = state.getByRole("combobox", { name: "UI state selectors", exact: true });
  await expect(actions).toContainText("Beside state");
  await actions.click();
  await page.getByRole("radio", { name: "Actions directory", exact: true }).click();
  await expect(selectors).toContainText("Beside state");
  await selectors.click();
  await page.getByRole("radio", { name: "Selectors directory", exact: true }).click();
  await expect(state.getByRole("combobox", { name: "UI state writes", exact: true })).toContainText("Through actions");
  await page.getByRole("button", { name: "Expand all", exact: true }).click();

  const ui = "client/src/features/orders/ui";
  const locations = [
    ["state/store", "Tworzy magazyn i przechowuje aktualny stan"],
    ["state/selectors", "Czyste funkcje wybierające dane ze stanu"],
    ["state/actions", "Funkcje odpowiedzialne za aktualizację stanu"],
    ["hooks", "Łączy mechanizmy Reacta ze store’em i udostępnia wygodne API komponentom"],
    ["components", "Wyświetla dane i obsługuje interakcje"],
  ];
  for (const [suffix, responsibility] of locations) {
    await expect(page.getByRole("button", { name: `Inspect ${ui}/${suffix}`, exact: true })).toContainText(responsibility);
  }
  const actionFolder = page.getByRole("button", { name: `Inspect ${ui}/state/actions`, exact: true });
  await actionFolder.click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.getByRole("region", { name: "Folder responsibility", exact: true })).toContainText("Funkcje odpowiedzialne za aktualizację stanu");
  await page.screenshot({ path: testInfo.outputPath("folder-responsibilities.png"), animations: "disabled" });

  await actions.click();
  await page.getByRole("radio", { name: "Beside state", exact: true }).click();
  await expect(actionFolder).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Inspect ${ui}/state/selectors`, exact: true })).toBeVisible();
  await expect(selectors).toContainText("Selectors directory");
});

test("keeps the next choice popup open when the previous popup finishes closing", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-01-01T10:00:00Z") });
  await page.goto("/structure");
  await category(page, "UI");
  const uiSettings = await openSettings(page, "UI", "React UI");
  await page.addStyleTag({ content: "[data-testid='architecture-choice-popup'] { animation: none !important; }" });
  await page.clock.pauseAt(new Date("2026-01-01T11:00:00Z"));
  await uiSettings.getByRole("combobox", { name: "React local state policy", exact: true }).press("Enter");
  await page.getByRole("radio", { name: "Components + presentation hooks", exact: true }).press("Space");
  // Open the next control before Radix runs the previous focus scope's cleanup timer.
  await uiSettings.getByRole("combobox", { name: "Presentation model placement", exact: true }).press("Enter");
  const popup = page.getByRole("dialog", { name: "Presentation model placement choices", exact: true });
  await expect(popup).toBeVisible();
  await page.clock.runFor(50);
  await expect(popup).toBeVisible();
  await popup.getByRole("radio", { name: "Model directory", exact: true }).press("Space");
  await expect(uiSettings.getByRole("combobox", { name: "Presentation model placement", exact: true })).toContainText("Model directory");
});

test("explains the unavailable React direct API choice and restores focus", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/structure");
  await category(page, "State");
  await setSwitchState(page, "Feature UI state", true);
  const state = await openSettings(page, "State", "Feature UI state");
  const trigger = state.getByRole("combobox", { name: "UI state writes", exact: true });
  await expect(state).not.toContainText("Decision ui-state-engine=");
  await trigger.click();
  await expect(page.getByRole("radio", { name: "Direct API", exact: true })).toBeDisabled();
  const info = page.getByRole("button", { name: "Info: Direct API · UI state writes", exact: true });
  await expect(info).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath("disabled-option-info.png"), animations: "disabled" });
  await info.click();
  const dialog = page.getByRole("dialog", { name: "Why is this choice unavailable?" });
  await expect(dialog).toBeVisible();
  const blocking = dialog.locator(`[data-testid="dependency-relationship"][data-satisfied="false"]`);
  await expect(blocking).toHaveCount(1);
  await expect(blocking).toContainText("Direct API");
  await expect(blocking).toContainText("Shared UI state implementation");
  await expect(blocking).toContainText("React reducer + context");
  await expect(dialog).toContainText("Feature: orders");
  await expect(dialog.getByText("Decision ui-state-access=direct", { exact: false })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("react-direct-api-dependencies.png"), animations: "disabled" });
  await dialog.getByRole("tab", { name: "Technical details", exact: true }).click();
  await expect(dialog).toContainText("Decision ui-state-engine=react requires ui-state-access=actions");
  await dialog.getByRole("tab", { name: "Dependencies", exact: true }).click();
  for (let index = 0; index < 7; index += 1) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText("Through actions");
  expect(errors).toEqual([]);
});

test("opens an incoming dependency explanation entirely with the keyboard", async ({ page }) => {
  await page.goto("/structure");
  await category(page, "State");
  await setSwitchState(page, "Feature UI state", true);
  const state = await openSettings(page, "State", "Feature UI state");
  const trigger = state.getByRole("combobox", { name: "UI state binding", exact: true });
  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  const info = page.getByRole("button", { name: "Info: Direct consumption · UI state binding", exact: true });
  for (let index = 0; index < 4 && !await info.evaluate((element) => element === document.activeElement); index += 1) await page.keyboard.press("Tab");
  await expect(info).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Why is this choice unavailable?" });
  const blocking = dialog.locator(`[data-testid="dependency-relationship"][data-satisfied="false"]`);
  await expect(blocking).toContainText("Shared UI state implementation");
  await expect(blocking).toContainText("React reducer + context");
  await expect(blocking).toContainText("Separate hooks");
  await expect(blocking).toContainText("With this choice: Direct consumption");
  await dialog.getByRole("button", { name: "Close explanation", exact: true }).click();
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText("Separate hooks");
});

test("explains blocked capabilities and profiles with human labels", async ({ page }) => {
  await page.goto("/structure");
  await category(page, "State");
  const cache = page.getByRole("region", { name: "Server cache", exact: true });
  await expect(cache.getByRole("switch")).toBeDisabled();
  const switchInfo = cache.getByRole("button", { name: "Info: Server cache capability", exact: true });
  await switchInfo.click();
  const dialog = page.getByRole("dialog", { name: "Why is this choice unavailable?" });
  await expect(dialog).toContainText("Backend integration");
  await expect(dialog).toContainText("Currently: Off");
  await page.keyboard.press("Escape");
  await expect(switchInfo).toBeFocused();
  await category(page, "Backend");
  const backend = await openSettings(page, "Backend", "Backend integration");
  const profile = backend.getByRole("combobox", { name: "Backend integration profile", exact: true });
  await profile.click();
  await expect(page.getByRole("radio", { name: "Advanced · v1", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Info: Advanced · v1 · Backend integration profile", exact: true }).click();
  await expect(dialog).toContainText("Backend integration");
  await expect(dialog).toContainText("Enable Backend integration in Backend.");
  await expect(dialog.getByText("Enable required extension:", { exact: false })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(profile).toBeFocused();
  await expect(profile).toContainText("No profile");
});

test("explains example prerequisites while allowing neutral starters to be excluded", async ({ page }) => {
  await page.goto("/structure");
  await selectRepositorySeedSettings(page);
  await page.getByLabel("Seed target application", { exact: true }).selectOption("client");
  await page.getByLabel("Seed target feature", { exact: true }).selectOption("orders");
  await page.getByRole("button", { name: "Info: Orders API example", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Why is this choice unavailable?" });
  await expect(dialog).toContainText("TanStack Query v5");
  await expect(dialog).toContainText("Server cache");
  await expect(dialog).toContainText("Backend integration");
  await page.keyboard.press("Escape");
  await page.getByLabel("Active owner", { exact: true }).selectOption("client");
  await category(page, "State");
  await setSwitchState(page, "Feature UI state", true);
  await selectRepositorySeedSettings(page);
  await page.getByLabel("Seed target application", { exact: true }).selectOption("client");
  await page.getByLabel("Seed target feature", { exact: true }).selectOption("orders");
  const productFilters = page.getByRole("checkbox", { name: "Include Product filters example for orders", exact: true });
  await productFilters.check();
  const includeStarters = page.getByRole("checkbox", { name: "Include neutral starter files", exact: true });
  await includeStarters.uncheck();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await includeStarters.check();
  await expect(productFilters).toBeChecked();
  const model = page.getByRole("checkbox", { name: "Include starter file client/src/features/orders/ui/state/store/state.ts", exact: true });
  await expect(model).toBeEnabled();
  await model.uncheck();
  await expect(model).not.toBeChecked();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
