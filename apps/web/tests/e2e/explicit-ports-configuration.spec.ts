import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

test("keeps explicit ports local to the selected feature in the tree and exported design", async ({ page }) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "Project", exact: true }).click();
  await configuration.getByRole("textbox", { name: "New feature name", exact: true }).fill("billing");
  await configuration.getByRole("button", { name: "Add feature", exact: true }).click();

  await configuration.getByRole("tab", { name: "Application", exact: true }).click();
  const activeFeature = configuration.getByRole("combobox", { name: "Active feature", exact: true });
  await expect(activeFeature).toHaveValue("billing");
  const ports = configuration.getByRole("switch", { name: "Explicit ports", exact: true });
  await expect(ports).not.toBeChecked();
  await ports.click();
  await expect(ports).toBeChecked();

  const search = page.getByRole("textbox", { name: "Search structure", exact: true });
  await search.fill("client/src/features/billing/application/ports");
  await expect(page.getByRole("button", { name: "Inspect client/src/features/billing/application/ports", exact: true })).toBeVisible();
  await search.fill("client/src/features/orders/application/ports");
  await expect(page.getByRole("button", { name: "Inspect client/src/features/orders/application/ports", exact: true })).toHaveCount(0);
  await search.fill("");

  await page.getByRole("button", { name: "Preview seed", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Start with this structure" });
  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download design JSON", exact: true }).click();
  const download = await downloadPromise;
  const design = JSON.parse(await readFile(await download.path(), "utf8")) as {
    architecture: { features: Record<string, { extensions?: Record<string, boolean> }> };
  };
  expect(design.architecture.features.billing.extensions?.["explicit-ports"]).toBe(true);
  expect(design.architecture.features.orders?.extensions?.["explicit-ports"]).not.toBe(true);
});
