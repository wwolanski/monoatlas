import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";
import { createRepositoryDesign, createRepositorySeedProject, materializeArchitecture, readRepositoryDesign } from "@repoatlas/analyzer/architecture";
import type { RepositoryDesign } from "@repoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

test("designs independent client/server owners and exports the exact browser and Node seed", async ({ page }, testInfo) => {
  await page.goto("/structure.html?view=repository");
  const navigation = page.getByRole("navigation", { name: "Repository owners", exact: true });
  await navigation.getByRole("button").first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(navigation.getByRole("button").nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByLabel("Workspace root", { exact: true }).fill("unsaved-root");

  for (const [id, kind] of [["admin", "react-client"], ["api", "node-server"], ["money", "pure"]]) {
    await page.getByLabel("New owner ID", { exact: true }).fill(id);
    await page.getByLabel("New owner kind", { exact: true }).selectOption(kind);
    await page.getByRole("button", { name: "Add owner", exact: true }).click();
  }
  await navigation.locator("button[title='apps/admin']").click();
  await expect(page.getByLabel("Workspace root", { exact: true })).toHaveValue("apps/admin");
  await page.getByLabel("Business units", { exact: true }).fill("billing");
  await page.getByRole("button", { name: "Save business units", exact: true }).click();
  await navigation.locator("button[title='apps/admin/src/features/billing']").click();
  await page.getByLabel("Use-case organization", { exact: true }).selectOption("read-write");
  await navigation.locator("button[title='apps/api']").click();
  await page.getByLabel("Business units", { exact: true }).fill("billing");
  await page.getByRole("button", { name: "Save business units", exact: true }).click();
  await navigation.locator("button[title='apps/api/src/modules/billing/presentation']").click();
  await expect(page.getByText("Server presentation owns inbound transport, validation and serialization.", { exact: true })).toBeVisible();
  await navigation.locator("button[title='apps/admin/src/features/billing/ui']").click();
  await expect(page.getByText("Client UI presents React components, hooks and view models.", { exact: true })).toBeVisible();

  const href = await page.getByRole("link", { name: "Export repository design", exact: true }).getAttribute("href");
  const exported = JSON.parse(decodeURIComponent(href?.split(",").slice(1).join(",") ?? "null")) as RepositoryDesign;
  const config = readRepositoryDesign(exported);
  expect(config.workspaces.client.root).toBe("client");
  expect(config.applications.admin.architecture).toMatchObject({ features: { billing: { decisions: { "use-case-organization": "read-write" } } } });
  expect(config.applications.api.architecture).toMatchObject({ modules: { billing: { portsAndAdapters: true } } });
  const projected = createRepositorySeedProject(exported);
  await page.getByRole("button", { name: "Seed preview", exact: true }).click();
  await expect(page.getByTestId("repository-seed-fingerprint")).toHaveText(projected.fingerprint);
  const preview = await page.getByRole("link", { name: "Export seed preview", exact: true }).getAttribute("href");
  expect(JSON.parse(decodeURIComponent(preview?.split(",").slice(1).join(",") ?? "null"))).toEqual(projected);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("repository-designer.png"), fullPage: true });
});

test("imports and exports a report, retains evidence across edits, and marks a different design stale", async ({ page }, testInfo) => {
  await page.goto("/structure.html?view=repository");
  await page.getByRole("button", { name: "Load full system example", exact: true }).click();
  const href = await page.getByRole("link", { name: "Export repository design", exact: true }).getAttribute("href");
  const design = JSON.parse(decodeURIComponent(href?.split(",").slice(1).join(",") ?? "null")) as RepositoryDesign;
  const report = { apiVersion: "repoatlas.analysis/v2", status: "error", ok: false,
    configuration: { fingerprint: design.fingerprint }, freshness: { status: "current", fingerprint: "captured-input" },
    diagnostics: [{ ruleId: "BOUNDARY-007", severity: "error", message: "Use the declared public entry.", location: { file: "apps/client/src/main.ts", line: 4 }, repair: "Import from the public entry." }],
    errors: [{ stage: "typescript", message: "Build the declared package before checking this consumer." }],
    unknown: [{ path: "apps/client/src/main.ts", reason: "Computed import cannot be resolved." }],
    execution: { records: [{ owner: { kind: "application", applicationId: "client", workspaceId: "client" }, status: "disabled" }] },
    graph: { nodes: [], edges: [], unknown: [], errors: [] } };
  const raw = JSON.stringify(report, null, 4);
  await page.getByRole("button", { name: "Evidence and graphs", exact: true }).click();
  await page.getByLabel("Choose report JSON", { exact: true }).setInputFiles({ name: "report.json", mimeType: "application/json", buffer: Buffer.from(raw) });
  await expect(page.getByText(/Configuration: current.*workspace freshness: unknown/)).toBeVisible();
  const problems = page.getByRole("region", { name: "Analysis errors and unknown evidence", exact: true });
  await expect(problems).toContainText("Build the declared package before checking this consumer.");
  await expect(problems).toContainText("Computed import cannot be resolved.");
  await page.getByRole("button", { name: "Design", exact: true }).click();
  await page.getByRole("navigation", { name: "Repository owners", exact: true }).locator("button[title='apps/client']").click();
  await page.getByLabel("Workspace root", { exact: true }).fill("apps/storefront");
  await page.getByRole("button", { name: "Save workspace root", exact: true }).click();
  await page.getByRole("button", { name: "Evidence and graphs", exact: true }).click();
  await expect(page.getByText(/Configuration: stale.*workspace freshness: stale/)).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export original report JSON", exact: true }).click();
  const download = await downloadPromise;
  const filename = testInfo.outputPath("report.json");
  await download.saveAs(filename);
  expect(await readFile(filename, "utf8")).toBe(raw);
});

test("filters a large owner tree and rejects a bad imported design without losing the document", async ({ page }) => {
  const source = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: Array.from({ length: 80 }, (_, index) => `unit-${index}`) }], packages: [], unmanaged: [] });
  // Keep a client in the fixture to exercise distinct profile roles in the same import.
  const config = { ...source, workspaces: { ...source.workspaces, client: { root: "apps/client", manifest: "apps/client/package.json" } }, applications: { ...source.applications, client: { workspaceId: "client", profile: { id: "react-client" as const, version: 1 as const }, units: ["orders"], architecture: materializeArchitecture({}, { featureNames: ["orders"] }), testing: null, scaffolding: null, rules: {} } } };
  const design = createRepositoryDesign(config);
  await page.goto("/structure.html?view=repository");
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({ name: "design.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(design)) });
  await expect(page.getByText(/Showing 200 of/)).toBeVisible();
  await page.getByLabel("Search owners and roles", { exact: true }).fill("unit-79/presentation");
  const navigation = page.getByRole("navigation", { name: "Repository owners", exact: true });
  await expect(navigation.getByRole("button")).toHaveCount(1);
  await navigation.getByRole("button").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "api / unit-79 / presentation", exact: true })).toBeVisible();
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ ...design, catalogVersion: 999 })) });
  await expect(page.getByRole("alert")).toContainText("Import rejected");
  await expect(navigation.getByRole("button")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Export repository design", exact: true })).toBeVisible();
});
