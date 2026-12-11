/*
 * @scenario-id web-ports-and-adapters-configuration
 * @targets application:web
 * @scenario keeps ports and adapters local to the selected feature in the tree and exported design
 * @flow Desktop browser interaction → rendered MonoAtlas workspace → observed result.
 * @expect keeps ports and adapters local to the selected feature in the tree and exported design
 */

import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { createActiveClientSeedDesign, readRepositoryDesign, selectRepositorySeedSettings } from "./helpers.js";

test("keeps ports and adapters local to the selected feature in the tree and exported design", async ({ page }) => {
  await page.goto("/structure");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "Project", exact: true }).click();
  await configuration.getByRole("textbox", { name: "New feature name", exact: true }).fill("billing");
  await configuration.getByRole("button", { name: "Add feature", exact: true }).click();

  await configuration.getByRole("tab", { name: "Application", exact: true }).click();
  const activeFeature = configuration.getByRole("combobox", { name: "Active feature", exact: true });
  await expect(activeFeature).toHaveValue("billing");
  const ports = configuration.getByRole("switch", { name: "Ports and adapters", exact: true });
  await expect(ports).not.toBeChecked();
  await ports.click();
  await expect(ports).toBeChecked();
  await configuration.getByRole("button", { name: "Configure Ports and adapters", exact: true }).click();

  const search = page.getByRole("textbox", { name: "Search structure", exact: true });
  for (const directory of ["application/ports", "infrastructure/adapters"]) {
    const path = `client/src/features/billing/${directory}`;
    await search.fill(path);
    await expect(page.getByRole("button", { name: `Inspect ${path}`, exact: true })).toBeVisible();
  }
  await ports.click();
  await expect(ports).not.toBeChecked();
  for (const directory of ["application/ports", "infrastructure/adapters"]) {
    const path = `client/src/features/billing/${directory}`;
    await search.fill(path);
    await expect(page.getByRole("button", { name: `Inspect ${path}`, exact: true })).toHaveCount(0);
  }
  await ports.click();
  await expect(ports).toBeChecked();

  await selectRepositorySeedSettings(page);
  await page.getByLabel("Seed target application", { exact: true }).selectOption("client");
  await page.getByLabel("Seed target feature", { exact: true }).selectOption("billing");
  await configuration.getByRole("checkbox", { name: "Include Injected operation example for billing", exact: true }).check();
  await page.getByLabel("Active owner", { exact: true }).selectOption("client");
  await configuration.getByRole("tab", { name: "Application", exact: true }).click();
  await configuration.getByRole("button", { name: "Configure Ports and adapters", exact: true }).click();
  const declarations = configuration.getByTestId("ports-adapters-declarations");
  await expect(declarations).toContainText("Declared example relationships · not run");
  await expect(declarations).toContainText("implementation: createInMemoryOperationAdapter → OperationPort");

  await activeFeature.selectOption("orders");
  await expect(configuration.getByRole("switch", { name: "Ports and adapters", exact: true })).not.toBeChecked();
  await activeFeature.selectOption("billing");
  await expect(ports).toBeChecked();

  await search.fill("client/src/features/billing/application/ports");
  await expect(page.getByRole("button", { name: "Inspect client/src/features/billing/application/ports", exact: true })).toBeVisible();
  await search.fill("client/src/features/billing/infrastructure/adapters");
  await expect(page.getByRole("button", { name: "Inspect client/src/features/billing/infrastructure/adapters", exact: true })).toBeVisible();
  await search.fill("client/src/features/orders/application/ports");
  await expect(page.getByRole("button", { name: "Inspect client/src/features/orders/application/ports", exact: true })).toHaveCount(0);
  await search.fill("");

  await page.getByRole("button", { name: "Preview seed", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Start with this structure" });
  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download design JSON", exact: true }).click();
  const download = await downloadPromise;
  const { config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
  const design = createActiveClientSeedDesign(repositoryConfig);
  expect(design.architecture.features.billing.extensions?.["ports-and-adapters"]).toBe(true);
  expect(design.architecture.features.orders?.extensions?.["ports-and-adapters"]).not.toBe(true);
  expect(design.selection.examples).toContainEqual({ id: "injected-operation", owner: "billing" });
  expect(design.selection.examples).not.toContainEqual({ id: "injected-operation", owner: "orders" });
});
