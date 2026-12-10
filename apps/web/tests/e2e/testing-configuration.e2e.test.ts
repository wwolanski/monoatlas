/*
 * @scenario-id web-testing-configuration
 * @targets application:web
 * @scenario exposes analyzer testing scopes for repository, server and package owners
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → exported repository design.
 * @expect owner test roots, source roots and declared suites are saved to their own scopes
 */

import { expect, test } from "@playwright/test";
import { createRepositoryDesign, createSystemSeedDesign, createSystemSeedProject, readRepositoryDesign } from "@repoatlas/analyzer/architecture";
import type { RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

test("edits test scopes and suites through accessible dialogs and exports the declarations", async ({ page }) => {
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
  await expect(owner).toHaveValue(".");
  await testsTab.click();
  await expect(testsTab).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Configure testing system", exact: true }).click();
  const scope = page.getByRole("region", { name: "Test scope", exact: true });
  await expect(scope).toHaveCount(1);
  await expect(scope.getByText("tests", { exact: true })).toBeVisible();
  await scope.getByRole("button", { name: "Edit test scope", exact: true }).click();
  const scopeDialog = page.getByRole("dialog", { name: "Edit test scope", exact: true });
  await expect(scopeDialog.getByRole("textbox", { name: "Test root", exact: true })).toHaveValue("tests");
  await expect(scopeDialog.getByRole("textbox", { name: "Test root", exact: true })).toHaveAttribute("readonly", "");
  await scopeDialog.getByRole("combobox").first().selectOption("unmanaged");
  await scopeDialog.getByLabel("Reason", { exact: true }).fill("Repository tests are coordinated here.");
  const addSourceRoot = scopeDialog.getByRole("button", { name: "Add source roots", exact: true });
  await addSourceRoot.click();
  const repositoryRoot = scopeDialog.getByRole("textbox", { name: "Source roots 1", exact: true });
  await expect(repositoryRoot).toBeFocused();
  await repositoryRoot.fill("scripts");
  // Invalid repository-relative paths are rejected without closing the dialog or losing focus.
  await repositoryRoot.fill("../outside");
  await scopeDialog.getByRole("button", { name: "Save test scope", exact: true }).click();
  await expect(scopeDialog.getByRole("alert")).toBeVisible();
  await expect(scopeDialog).toBeVisible();
  await expect(scopeDialog.getByRole("button", { name: "Save test scope", exact: true })).toBeFocused();
  await repositoryRoot.fill("scripts");
  await scopeDialog.getByRole("button", { name: "Save test scope", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Edit test scope", exact: true })).toHaveCount(0);
  await expect(owner).toHaveValue(".");
  await expect(testsTab).toHaveAttribute("aria-selected", "true");
  await expect(scope).toContainText("Unmanaged");
  await scope.getByRole("button", { name: "Edit test scope", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Edit test scope", exact: true }).getByRole("textbox", { name: "Source roots 1", exact: true })).toHaveValue("scripts");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  // Every settings destination is discoverable, and page navigation returns focus to its link.
  const settings = page.getByRole("region", { name: "Test settings", exact: true });
  const placementLink = settings.getByRole("button", { name: "File placement", exact: true });
  await expect(settings.getByRole("button", { name: "Discovery settings", exact: true })).toBeVisible();
  await expect(settings.getByRole("button", { name: "Test policies", exact: true })).toBeVisible();
  await placementLink.click();
  await expect(page.getByRole("region", { name: "Test placement", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to tests", exact: true }).click();
  await expect(placementLink).toBeFocused();
  await settings.getByRole("button", { name: "Discovery settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Discovery patterns", exact: true })).toBeVisible();
  const supportPatterns = page.getByRole("region", { name: "Repository test discovery", exact: true });
  await supportPatterns.getByText("Fixtures and support", { exact: true }).click();
  const addSupportPattern = supportPatterns.getByRole("button", { name: "Add fixture, mock, and support patterns", exact: true });
  await addSupportPattern.click();
  await expect(supportPatterns.getByRole("textbox", { name: "Fixture, mock, and support patterns 2", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Back to tests", exact: true }).click();
  await settings.getByRole("button", { name: "Test policies", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Test policies", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to tests", exact: true }).click();

  await owner.selectOption({ label: "Repository settings" });
  await testsTab.click();
  await page.getByRole("region", { name: "Test scope", exact: true }).getByRole("button", { name: "Edit test scope", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Edit test scope", exact: true }).getByRole("textbox", { name: "Source roots 1", exact: true })).toHaveValue("scripts");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  await owner.selectOption("services/api");
  await expect(owner).toHaveValue("services/api");
  await testsTab.click();
  const serverScope = page.getByRole("region", { name: "Test scope", exact: true });
  await serverScope.getByRole("button", { name: "Edit test scope", exact: true }).click();
  const serverDialog = page.getByRole("dialog", { name: "Edit test scope", exact: true });
  await expect(serverDialog.getByRole("textbox", { name: "Source roots 1", exact: true })).toHaveValue("src");
  await serverDialog.getByRole("textbox", { name: "Source roots 1", exact: true }).fill("src");
  const addServerRoot = serverDialog.getByRole("button", { name: "Add source roots", exact: true });
  await addServerRoot.press("Enter");
  const migrationRoot = serverDialog.getByRole("textbox", { name: "Source roots 2", exact: true });
  await expect(migrationRoot).toBeFocused();
  await migrationRoot.fill("migrations");
  await serverDialog.getByRole("textbox", { name: "Test root", exact: true }).fill("quality");
  await serverDialog.getByRole("button", { name: "Save test scope", exact: true }).click();
  await expect(owner).toHaveValue("services/api");
  await expect(testsTab).toHaveAttribute("aria-selected", "true");
  await serverScope.getByRole("button", { name: "Edit test scope", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Edit test scope", exact: true }).getByRole("textbox", { name: "Source roots 1", exact: true })).toHaveValue("src");
  await expect(page.getByRole("dialog", { name: "Edit test scope", exact: true }).getByRole("textbox", { name: "Source roots 2", exact: true })).toHaveValue("migrations");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  await owner.selectOption("packages/domain");
  await testsTab.click();
  const packageScope = page.getByRole("region", { name: "Test scope", exact: true });
  await expect(packageScope).toContainText("tests");
  const packageSettings = page.getByRole("region", { name: "Test settings", exact: true });
  await packageSettings.getByRole("button", { name: "File placement", exact: true }).click();
  const packagePlacement = page.getByRole("region", { name: "Test placement", exact: true });
  await expect(packagePlacement.getByText("packages/domain/tests/fixtures", { exact: true })).toBeVisible();
  await expect(packagePlacement.getByText("packages/domain/tests/support", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to tests", exact: true }).click();
  await expect(packageSettings.getByRole("button", { name: "Package settings", exact: true })).toBeVisible();
  await packageSettings.getByRole("button", { name: "Package settings", exact: true }).click();
  await expect(page.getByRole("region", { name: "Package test settings packages/domain", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to tests", exact: true }).click();

  const suites = page.getByRole("region", { name: "Test suites", exact: true });
  await expect(suites).toBeVisible();
  await suites.getByRole("button", { name: "New test suite", exact: true }).click();
  const suiteDialog = page.getByRole("dialog", { name: "New test suite", exact: true });
  await suiteDialog.getByRole("tab", { name: "File patterns", exact: true }).click();
  const include = suiteDialog.getByRole("textbox", { name: "Included file patterns 1", exact: true });
  await expect(include).toBeVisible();
  const addInclude = suiteDialog.getByRole("button", { name: "Add included file patterns", exact: true });
  await addInclude.press("Enter");
  const secondInclude = suiteDialog.getByRole("textbox", { name: "Included file patterns 2", exact: true });
  await expect(secondInclude).toBeFocused();
  await secondInclude.fill("packages/domain/tests/integration/**/*.test.ts");
  await suiteDialog.getByRole("tab", { name: "Overview", exact: true }).click();
  await suiteDialog.getByRole("textbox", { name: "Suite ID", exact: true }).fill("package-domain-integration-vitest");
  await suiteDialog.getByLabel("Test level", { exact: true }).selectOption("integration");
  await suiteDialog.getByRole("button", { name: "Save suite", exact: true }).click();
  await expect(page.getByRole("dialog", { name: /New test suite/ })).toHaveCount(0);
  await expect(suites.getByRole("button", { name: "Edit suite package-domain-integration-vitest", exact: true })).toBeVisible();

  const href = await page.getByRole("link", { name: "Export design JSON", exact: true }).getAttribute("href");
  expect(href).toBeTruthy();
  const exported = JSON.parse(decodeURIComponent(href!.split(",").slice(1).join(","))) as unknown;
  const saved = readRepositoryDesign(exported);
  expect(saved.testingSystem?.owners.find(({ owner }) => owner === "repository")).toMatchObject({ sourceRoots: ["scripts"], testRoot: "tests" });
  expect(saved.testingSystem?.owners.find(({ owner }) => owner === "application:api")).toMatchObject({ sourceRoots: ["src", "migrations"], testRoot: "quality" });
  expect(saved.testingSystem?.suites).toContainEqual(expect.objectContaining({ id: "package-domain-integration-vitest", owner: "package:domain", kind: "integration" }));
});

test("shows client suite placement and independent application testing settings", async ({ page }) => {
  await page.goto("/structure");
  const design = createRepositoryDesign(createSystemSeedProject(createSystemSeedDesign()).config);
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({
    name: "testing-system.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  await page.getByLabel("Active owner", { exact: true }).selectOption("apps/client");
  const configuration = page.getByRole("complementary", { name: "Configuration" });
  await configuration.getByRole("tab", { name: "Tests", exact: true }).click();
  const suites = configuration.getByRole("region", { name: "Test suites", exact: true });
  await expect(suites.getByRole("button", { name: "Edit suite client-unit", exact: true })).toBeVisible();
  await suites.getByRole("button", { name: "Edit suite client-unit", exact: true }).click();
  const suiteDialog = page.getByRole("dialog", { name: "Edit test suite · client-unit", exact: true });
  await expect(suiteDialog.getByLabel("Runner", { exact: true })).toHaveValue("node-test");
  await expect(suiteDialog.getByLabel("Cross-owner placement", { exact: true })).toHaveValue("repository");
  await suiteDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(configuration.getByRole("button", { name: "New test suite", exact: true })).toBeVisible();

  await configuration.getByRole("button", { name: "File placement", exact: true }).click();
  const placement = configuration.getByRole("region", { name: "Test placement", exact: true });
  await expect(placement.getByText("tests/integration", { exact: true })).toBeVisible();
  await expect(placement.getByText("apps/client/tests/integration", { exact: true })).toBeVisible();
  await configuration.getByRole("button", { name: "Back to tests", exact: true }).click();
  await configuration.getByRole("button", { name: "Application settings", exact: true }).click();
  await expect(configuration.getByRole("heading", { name: "Application settings", exact: true })).toBeVisible();
  const applicationTests = configuration.getByRole("region", { name: "Application test settings", exact: true });
  await expect(applicationTests.getByRole("switch", { name: "Manage React Vitest settings", exact: true })).not.toBeChecked();
  await expect(applicationTests).toHaveAttribute("data-muted", "true");
  await expect(applicationTests.getByRole("combobox", { name: "Coverage", exact: true })).toHaveCount(0);
  await configuration.getByRole("button", { name: "Back to tests", exact: true }).click();
  await expect(configuration.getByRole("region", { name: "Test suites", exact: true }).getByRole("button", { name: "Edit suite client-unit", exact: true })).toBeVisible();
});
