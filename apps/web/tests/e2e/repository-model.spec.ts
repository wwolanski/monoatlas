import { expect, test } from "@playwright/test";
import { inspectRepositoryModelPath, readRepositoryDesign } from "@repoatlas/analyzer/architecture";
import type { RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

test("resolves the same independent owners in Node and the browser and exports the reviewed design", async ({ page }) => {
  const source = repositoryModelConfig() as RepositoryModelConfig;
  const config = { ...source, applications: { ...source.applications, admin: { ...source.applications.admin, rules: { "BOUNDARY-007": false } } } };
  await page.goto("/structure.html");
  await page.getByText("Repository ownership", { exact: true }).click();
  await page.getByRole("textbox", { name: "Repository configuration", exact: true }).fill(JSON.stringify(config));
  await expect(page.getByText("Valid repository model · 4 applications", { exact: false })).toBeVisible();
  const pathInput = page.getByRole("textbox", { name: "Repository inspection path", exact: true });
  const output = page.getByTestId("repository-model-inspection");
  for (const path of [
    "apps/storefront/src/features/orders/domain/order.ts",
    "apps/admin/src/features/orders/ui/components/order-card.tsx",
    "services/api/src/modules/orders/presentation/http/orders.ts",
    "services/worker/src/modules/orders/domain/order.ts",
    "packages/contracts/src/domain/value.ts",
    "server/src/main.ts",
  ]) {
    await pathInput.fill(path);
    await expect.poll(async (): Promise<unknown> => JSON.parse(await output.textContent() ?? "null") as unknown).toEqual(inspectRepositoryModelPath(config, path));
  }
  const href = await page.getByRole("link", { name: "Export repository design", exact: true }).getAttribute("href");
  expect(readRepositoryDesign(JSON.parse(decodeURIComponent(href?.split(",").slice(1).join(",") ?? "null")))).toEqual(config);

  await page.getByRole("textbox", { name: "Repository configuration", exact: true }).fill(JSON.stringify({ ...config, catalogVersion: 999 }));
  await expect(page.getByRole("alert")).toContainText("catalogVersion");
  await expect(page.getByRole("link", { name: "Export repository design", exact: true })).toHaveCount(0);
});
