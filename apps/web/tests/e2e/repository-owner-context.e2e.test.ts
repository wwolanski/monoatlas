/*
 * @scenario-id web-repository-owner-context
 * @targets application:web
 * @scenario separates contract history for an application and package with the same ID
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect separates contract history for an application and package with the same ID
 */

import { expect, test } from "@playwright/test";
import { createRepositoryDesign } from "@repoatlas/analyzer/architecture";
import type { RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

test("separates contract history for an application and package with the same ID", async ({ page }) => {
  const config = repositoryModelConfig({
    apps: [
      { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
      { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders"] },
      { id: "contracts", workspaceId: "contracts-app", root: "apps/contracts", units: ["orders"] },
    ],
  }) as RepositoryModelConfig;
  expect(config.packages.contracts).toBeDefined();

  await page.goto("/structure.html");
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
