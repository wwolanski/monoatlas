/*
 * @scenario-id web-repository-model
 * @targets application:web
 * @scenario inspects the same owner paths in Node and the unified Structure workspace
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect inspects the same owner paths in Node and the unified Structure workspace
 */

import { expect, test } from "@playwright/test";
import { createRepositoryDesign, inspectRepositoryModelPath, readRepositoryDesign } from "@repoatlas/analyzer/architecture";
import type { RepositoryDesign, RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { closeRepositoryActions, openRepositoryConfiguration, repositoryDesignExportLink } from "./helpers.js";

function decodeDataUrl(href: string | null): unknown {
  return JSON.parse(decodeURIComponent(href?.split(",").slice(1).join(",") ?? "null")) as unknown;
}

test("inspects the same owner paths in Node and the unified Structure workspace", async ({ page }) => {
  const source = repositoryModelConfig() as RepositoryModelConfig;
  const config = { ...source, applications: { ...source.applications, admin: { ...source.applications.admin, rules: { "BOUNDARY-007": false } } } };
  await page.goto("/structure.html");
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({ name: "design.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(createRepositoryDesign(config))) });
  const pathInput = page.getByRole("textbox", { name: "Repository inspection path", exact: true });
  await expect(pathInput).toBeVisible();
  await page.getByText("Full inspection model", { exact: true }).click();
  const output = page.getByTestId("repository-model-inspection");
  for (const path of [
    "apps/storefront/src/features/orders/domain/order.ts",
    "apps/admin/src/features/orders/ui/components/order-card.tsx",
    "services/api/src/modules/orders/presentation/http/orders.ts",
    "services/worker/src/modules/orders/domain/order.ts",
    "packages/contracts/src/domain/value.ts",
    "misc",
    "server/src/main.ts",
  ]) {
    await pathInput.fill(path);
    await expect.poll(async (): Promise<unknown> => JSON.parse(await output.textContent() ?? "null") as unknown).toEqual(inspectRepositoryModelPath(config, path));
  }
  const href = await (await repositoryDesignExportLink(page)).getAttribute("href");
  await closeRepositoryActions(page);
  expect(readRepositoryDesign(decodeDataUrl(href) as RepositoryDesign)).toEqual(config);

  await pathInput.fill("apps/admin/src/features/orders/ui/components/order-card.tsx");
  const configuration = await openRepositoryConfiguration(page);
  await configuration.fill(JSON.stringify({ ...config, catalogVersion: 999 }));
  await expect(page.getByTestId("projection-error")).toContainText("catalogVersion");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const invalidExport = await repositoryDesignExportLink(page);
  await expect(invalidExport).toHaveAttribute("aria-disabled", "true");
  await expect(invalidExport).not.toHaveAttribute("href", /.+/);
  await closeRepositoryActions(page);
  const restoredConfiguration = await openRepositoryConfiguration(page);
  await restoredConfiguration.fill(JSON.stringify(config));
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const restoredHref = await (await repositoryDesignExportLink(page)).getAttribute("href");
  expect(readRepositoryDesign(decodeDataUrl(restoredHref) as RepositoryDesign)).toEqual(config);
});
