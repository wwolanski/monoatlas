/*
 * @scenario-id web-tests-workspace
 * @targets application:web
 * @scenario application identity derives test paths and exports application-scoped choices
 * @flow Desktop browser interaction → rendered MonoAtlas workspace → observed result.
 * @expect application identity derives test paths and exports application-scoped choices
 */

import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { createActiveClientSeedDesign, readRepositoryDesign } from "./helpers.js";

test("application identity derives test paths and exports application-scoped choices", async ({ page }) => {
  await page.goto("/structure");

  const mainNavigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(mainNavigation.getByRole("link", { name: "Tests" })).toHaveCount(0);

  const configuration = page.getByRole("complementary", { name: "Configuration" });
  await configuration.getByRole("tab", { name: "Project" }).click();
  const identity = configuration.getByRole("textbox", { name: "Application identity" });
  const root = configuration.getByRole("textbox", { name: "Application root" });
  await expect(identity).toHaveValue("client");
  await expect(root).toHaveValue("client");
  await expect(configuration.locator(`[data-testid='application-derived-paths']`)).toContainText("client/src");
  await expect(configuration.locator(`[data-testid='application-derived-paths']`)).toContainText("client/src/features");
  await expect(configuration.locator(`[data-testid='application-derived-paths']`)).toContainText("client/tests");

  await identity.fill("storefront");
  await root.fill("apps/storefront");
  await expect(configuration.locator(`[data-testid='application-derived-paths']`)).toContainText("apps/storefront/src");
  await expect(configuration.locator(`[data-testid='application-derived-paths']`)).toContainText("apps/storefront/src/features");
  await expect(configuration.locator(`[data-testid='application-derived-paths']`)).toContainText("apps/storefront/tests");

  await configuration.getByRole("tab", { name: "Tests" }).click();
  await expect(configuration.getByRole("region", { name: "Test scope", exact: true })).toContainText("apps/storefront/tests");
  const testSettings = configuration.getByRole("region", { name: "Test settings", exact: true });
  await testSettings.getByRole("button", { name: "Application settings", exact: true }).click();
  await expect(configuration.getByRole("heading", { name: "Application settings", exact: true })).toBeVisible();
  const seedTests = configuration.getByRole("region", { name: "React seed tests", exact: true });
  await expect(seedTests).toContainText("Vitest");
  await expect(seedTests).toContainText("Mirrored");
  await expect(seedTests).toContainText("jsdom");
  const coverage = seedTests.getByRole("combobox", { name: "Coverage" });
  await expect(coverage).toContainText("V8 coverage");
  await coverage.click();
  const coverageChoices = page.getByRole("radiogroup", { name: "Coverage", exact: true });
  await expect(coverageChoices.getByRole("radio", { name: "Disabled", exact: true })).toBeVisible();
  await expect(coverageChoices.getByRole("radio", { name: "V8 coverage", exact: true })).toBeVisible();
  await coverageChoices.getByRole("radio", { name: "Disabled", exact: true }).click();
  await expect(coverage).toContainText("Disabled");
  await expect(seedTests.getByRole("switch", { name: "Manage Vitest tests", exact: true })).toBeChecked();
  const generatedFiles = configuration.getByRole("region", { name: "Generated test files", exact: true });
  const testFiles = generatedFiles.locator("details").filter({ hasText: "Test files" });
  await expect(testFiles).toBeVisible();
  await testFiles.locator("summary").click();
  await expect(generatedFiles.locator(`[data-testid='configuration-test-files'] code`).filter({ hasText: /apps\/storefront\/tests\/src\/features\/orders\/.*\.unit\.test\.(ts|tsx)$/ }).first()).toBeVisible();
  const journeys = generatedFiles.locator("details").filter({ hasText: "Browser journeys" });
  await expect(journeys).toBeVisible();
  await journeys.locator("summary").click();
  await expect(generatedFiles).toContainText("apps/storefront/tests/e2e/");
  await generatedFiles.getByText("Runner configuration", { exact: true }).click();
  await expect(generatedFiles.getByText("vitest.config.js", { exact: true })).toBeVisible();
  await configuration.getByRole("button", { name: "Back to tests", exact: true }).click();
  await expect(configuration.getByRole("region", { name: "Test suites", exact: true }).getByRole("button", { name: "Edit suite client-e2e", exact: true })).toBeVisible();

  const preview = page.getByRole("button", { name: "Preview seed" });
  await preview.click();
  const dialog = page.getByRole("dialog", { name: "Start with this structure" });
  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download design JSON" }).click();
  const download = await downloadPromise;
  const { config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
  const design = createActiveClientSeedDesign(repositoryConfig);
  expect(design.applications).toEqual({ storefront: { kind: "react-client", root: "apps/storefront", testing: {
    runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "none",
  } } });
  expect(design.paths).toEqual({ source: "apps/storefront/src", features: "apps/storefront/src/features", tests: "apps/storefront/tests", packages: null });
});

test("invalid application drafts stay visible while Tests uses the last valid projection", async ({ page }) => {
  await page.goto("/structure");
  const configuration = page.getByRole("complementary", { name: "Configuration" });
  const designError = configuration.getByRole("region", { name: "Configuration scope", exact: true }).getByRole("alert");
  const preview = page.getByRole("button", { name: "Preview seed" });

  await configuration.getByRole("tab", { name: "Project" }).click();
  const identity = configuration.getByRole("textbox", { name: "Application identity" });
  const root = configuration.getByRole("textbox", { name: "Application root" });
  await identity.fill("Invalid Identity");
  await expect(identity).toHaveAttribute("aria-invalid", "true");
  await expect(designError).toContainText("Invalid application identity");
  await expect(preview).toBeDisabled();

  await configuration.getByRole("tab", { name: "Tests" }).click();
  await expect(designError).toContainText("Invalid application identity");
  await expect(configuration.getByRole("region", { name: "Test scope", exact: true })).toContainText("client/tests");
  await expect(configuration.getByRole("region", { name: "Test suites", exact: true }).getByRole("button", { name: "Edit suite client-e2e", exact: true })).toBeVisible();
  await expect(preview).toBeDisabled();

  await configuration.getByRole("tab", { name: "Project" }).click();
  await identity.fill("client");
  await root.fill("../outside");
  await expect(root).toHaveAttribute("aria-invalid", "true");
  await expect(designError).toContainText("applications.client.root");
  await expect(preview).toBeDisabled();

  await configuration.getByRole("tab", { name: "Tests" }).click();
  await expect(designError).toContainText("applications.client.root");
  await expect(configuration.getByRole("region", { name: "Test scope", exact: true })).toContainText("client/tests");
  await expect(preview).toBeDisabled();

  await configuration.getByRole("tab", { name: "Project" }).click();
  await root.fill("client");
  await expect(root).toHaveAttribute("aria-invalid", "false");
  await expect(preview).toBeEnabled();
  await configuration.getByRole("tab", { name: "Tests" }).click();
  await expect(configuration.getByRole("alert")).toHaveCount(0);
  await expect(configuration.getByRole("region", { name: "Test scope", exact: true })).toContainText("client/tests");
});

test("disables Vitest management while keeping browser journeys independently seeded", async ({ page }) => {
  await page.goto("/structure");
  const configuration = page.getByRole("complementary", { name: "Configuration" });
  await configuration.getByRole("tab", { name: "Tests" }).click();
  const testSettings = configuration.getByRole("region", { name: "Test settings", exact: true });
  await testSettings.getByRole("button", { name: "Application settings", exact: true }).click();
  const seedTests = configuration.getByRole("region", { name: "React seed tests", exact: true });
  const manageTests = seedTests.getByRole("switch", { name: "Manage Vitest tests" });
  await expect(manageTests).toHaveAttribute("aria-checked", "true");
  await manageTests.click();

  await expect(manageTests).toHaveAttribute("aria-checked", "false");
  await expect(seedTests).toContainText("Vitest test management is disabled");
  await expect(seedTests.getByRole("combobox", { name: "Coverage" })).toHaveCount(0);
  const journeys = configuration.getByRole("region", { name: "Browser journeys", exact: true }).locator("details");
  await expect(journeys).toBeVisible();
  await journeys.locator("summary").click();
  await expect(configuration.locator(`[data-testid='configuration-test-files'] code`).filter({ hasText: /client\/tests\/e2e\/.*\.e2e\.test\.ts$/ }).first()).toBeVisible();
  await configuration.getByRole("button", { name: "Back to tests", exact: true }).click();
  await expect(configuration.getByRole("region", { name: "Test scope", exact: true })).toContainText("client/tests");
  await expect(configuration.getByRole("region", { name: "Test suites", exact: true }).getByRole("button", { name: "Edit suite client-e2e", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Preview seed" }).click();
  const dialog = page.getByRole("dialog", { name: "Start with this structure" });
  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download design JSON" }).click();
  const download = await downloadPromise;
  const { config: repositoryConfig } = readRepositoryDesign(await readFile(await download.path(), "utf8"));
  const design = createActiveClientSeedDesign(repositoryConfig);
  expect(design.applications.client.testing).toBeNull();
  expect(repositoryConfig.testingSystem?.suites.map(({ runner }) => runner)).not.toContain("vitest");
  expect(repositoryConfig.testingSystem?.suites.map(({ runner }) => runner)).toContain("playwright");
});
