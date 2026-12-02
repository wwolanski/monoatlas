/*
 * @scenario-id web-testing-configuration
 * @targets application:web
 * @scenario exposes analyzer testing scopes for repository, server and package owners
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → exported repository design.
 * @expect owner test roots, source roots and declared suites are saved to their own scopes
 */

import { expect, test } from "@playwright/test";
import { createRepositoryDesign, readRepositoryDesign } from "@repoatlas/analyzer/architecture";
import type { RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

test("edits repository, server and package test scopes and exports the declarations", async ({ page }) => {
  const config = repositoryModelConfig({
    apps: [{ id: "client", workspaceId: "client", root: "apps/client", units: ["orders"] }],
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }],
    packages: [{ id: "domain", workspaceId: "domain", root: "packages/domain", name: "@example/domain", capabilities: ["node"] }],
    unmanaged: [],
  }) as RepositoryModelConfig;
  const design = createRepositoryDesign(config);

  await page.goto("/structure");
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({
    name: "testing-scopes.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });

  const owner = page.getByLabel("Active owner", { exact: true });
  const testsTab = page.getByRole("tab", { name: "Tests", exact: true });

  await owner.selectOption({ label: "Repository settings" });
  await testsTab.click();
  await page.getByRole("button", { name: "Configure testing system", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Test root", exact: true })).toHaveValue("tests");
  await expect(page.getByRole("textbox", { name: "Test root", exact: true })).toHaveAttribute("readonly", "");
  await page.getByRole("form", { name: "Test scope", exact: true }).getByRole("combobox").selectOption("unmanaged");
  await page.getByLabel("Reason", { exact: true }).fill("Repository tests are coordinated here.");
  await page.getByRole("textbox", { name: "Source roots", exact: true }).fill("scripts");
  await page.getByRole("button", { name: "Save test scope", exact: true }).click();
  await expect(page.getByText(/tests\/integration holds integration tests spanning multiple responsibilities/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Source roots", exact: true })).toHaveValue("scripts");
  await expect(page.getByRole("form", { name: "Test scope", exact: true }).getByRole("alert")).toHaveCount(0);
  await owner.selectOption({ label: "Repository settings" });
  await testsTab.click();
  await expect(page.getByRole("textbox", { name: "Source roots", exact: true })).toHaveValue("scripts");

  await owner.selectOption("services/api");
  await testsTab.click();
  await expect(page.getByRole("textbox", { name: "Source roots", exact: true })).toHaveValue("src");
  await page.getByRole("textbox", { name: "Source roots", exact: true }).fill("src\nmigrations");
  await page.getByRole("textbox", { name: "Test root", exact: true }).fill("quality");
  await page.getByRole("button", { name: "Save test scope", exact: true }).click();

  await owner.selectOption("packages/domain");
  await testsTab.click();
  await expect(page.getByRole("textbox", { name: "Test root", exact: true })).toHaveValue("tests");
  await expect(page.getByText(/packages\/domain\/tests\/fixtures/)).toBeVisible();
  await expect(page.getByText(/mocks/).first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Test suites", exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "New suite test level", exact: true }).selectOption("integration");
  await page.getByRole("button", { name: "Add suite", exact: true }).click();
  const suites = page.getByRole("region", { name: "Test suites", exact: true });
  await expect(suites.locator("summary").first()).toContainText("New suite · integration · vitest");
  await suites.getByRole("button", { name: "Save suite", exact: true }).click();
  await expect(suites.locator("summary").first()).toContainText("package-domain-integration-vitest");

  const href = await page.getByRole("link", { name: "Export design JSON", exact: true }).getAttribute("href");
  expect(href).toBeTruthy();
  const exported = JSON.parse(decodeURIComponent(href!.split(",").slice(1).join(","))) as unknown;
  const saved = readRepositoryDesign(exported);
  expect(saved.testingSystem?.owners.find(({ owner }) => owner === "repository")).toMatchObject({ sourceRoots: ["scripts"], testRoot: "tests" });
  expect(saved.testingSystem?.owners.find(({ owner }) => owner === "application:api")).toMatchObject({ sourceRoots: ["src", "migrations"], testRoot: "quality" });
  expect(saved.testingSystem?.suites).toContainEqual(expect.objectContaining({ id: "package-domain-integration-vitest", owner: "package:domain", kind: "integration" }));
});

test("shows the full system client's declared Node suite and cross-owner placement", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Repository actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Load full system example" }).click();
  await page.getByLabel("Active owner", { exact: true }).selectOption("apps/client");
  const configuration = page.getByRole("complementary", { name: "Configuration" });
  await configuration.getByRole("tab", { name: "Tests", exact: true }).click();
  await expect(configuration.getByText("client-unit · unit · node-test", { exact: true })).toBeVisible();
  await expect(configuration.getByRole("region", { name: "Test placement" }).getByText("tests/integration", { exact: true })).toBeVisible();
  await expect(configuration.getByRole("region", { name: "Test placement" }).getByText("apps/client/tests/integration", { exact: true })).toBeVisible();
  await expect(configuration.getByRole("switch", { name: "Manage React Vitest settings" })).not.toBeChecked();
  await expect(configuration.getByTestId("configuration-test-files")).toHaveCount(0);
});
