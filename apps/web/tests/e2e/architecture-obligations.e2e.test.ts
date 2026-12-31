/*
 * @scenario-id explorer-extension-obligations
 * @targets application:web
 * @scenario Explorer presents a declaration separately from the tree role and report evidence.
 * @flow Enable a UI state extension, inspect its rule applications and follow configuration and consumer paths with the keyboard.
 * @expect Missing reports remain not-run; imported current claims and stale reports keep their review freshness visible.
 */

import { expect, test } from "./test-fixtures.ts";

test("keeps declaration, configuration source, owner and report consumer navigable by keyboard", async ({ page }) => {
  await page.goto("/structure");
  const owner = page.getByRole("button", { name: "Inspect client/src/features/orders", exact: true });
  await owner.focus();
  await page.keyboard.press("Enter");
  const inspector = page.getByLabel("Inspector", { exact: true });
  const obligations = page.getByTestId("repository-obligations");
  await expect(obligations).toContainText("Declared requirements");
  await expect(obligations).toContainText("Optional tree role:");
  await expect(obligations).toContainText("not run; no report is imported.");

  const stateSetting = page.getByRole("button", { name: "Configure Feature UI state", exact: true });
  await stateSetting.focus();
  await page.keyboard.press("Enter");
  const settings = page.getByRole("complementary", { name: "Feature UI state settings" });
  await expect(settings).toBeVisible();
  if (await settings.getByRole("button", { name: "Enable extension" }).isVisible()) {
    const enable = settings.getByRole("button", { name: "Enable extension" });
    await enable.focus();
    await page.keyboard.press("Enter");
  }
  await expect(settings).toContainText("Enabled");
  await page.keyboard.press("Escape");

  const ui = page.getByRole("button", { name: "Inspect client/src/features/orders/ui", exact: true });
  await ui.focus();
  await page.keyboard.press("ArrowRight");
  const state = page.getByRole("button", { name: "Inspect client/src/features/orders/ui/state", exact: true });
  await state.focus();
  await page.keyboard.press("ArrowRight");
  const store = page.getByRole("button", { name: "Inspect client/src/features/orders/ui/state/store", exact: true });
  await expect(store).toBeVisible();
  await store.focus();
  await page.keyboard.press("Enter");
  await expect(obligations).toContainText("STATE-016");

  const decisions = inspector.getByRole("tab", { name: "Relationships" });
  await decisions.focus();
  await page.keyboard.press("Enter");
  const sourceLink = inspector.getByRole("button", { name: /Feature UI state enables this location/ });
  await sourceLink.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("complementary", { name: "Feature UI state settings" })).toBeVisible();
  await page.keyboard.press("Escape");

  const overview = inspector.getByRole("tab", { name: "Overview" });
  await overview.focus();
  await page.keyboard.press("Enter");
  const modelDisclosure = inspector.locator("details").filter({ has: page.getByText("Full inspection model", { exact: true }) });
  await modelDisclosure.locator("summary").focus();
  await page.keyboard.press("Enter");
  const modelText = await page.getByTestId("repository-model-inspection").innerText();
  const model = JSON.parse(modelText) as {
    fingerprint: string;
    ruleApplications: { id: string; ruleId: string; target: { paths: string[] } }[];
  };
  const application = model.ruleApplications.find(({ ruleId }) => ruleId === "STATE-016" || ruleId === "STATE-017");
  expect(application, "the enabled UI state must expose its definition or use obligation").toBeDefined();
  if (!application) throw new Error("The UI state rule application is missing.");
  const targetPath = application.target.paths[0];
  expect(targetPath, "the rule application must expose its declared target path").toBeTruthy();
  if (!targetPath) throw new Error("The UI state rule application has no target path.");
  const consumerPath = `${targetPath}/consumer.tsx`;
  const importReport = async (configurationFingerprint: string, marker: string) => {
    await page.getByRole("button", { name: "Analysis report" }).focus();
    await page.keyboard.press("Enter");
    const reportDialog = page.getByRole("dialog", { name: "Analysis report" });
    const paste = reportDialog.getByText("Paste report JSON", { exact: true });
    await paste.focus();
    await page.keyboard.press("Enter");
    await reportDialog.getByLabel("Analysis report JSON").fill(JSON.stringify({
      apiVersion: "monoatlas.analysis/v2",
      analyzerVersion: "2.0.0",
      configuration: { fingerprint: configurationFingerprint },
      freshness: { status: "current", fingerprint: `fixture-${marker}` },
      diagnostics: [{ ruleId: application.ruleId, ruleApplicationId: application.id, severity: "warning",
        message: `Fixture report ${marker} for the declared UI state.`, location: { file: consumerPath } }],
      errors: [],
    }));
    await expect(reportDialog).toContainText(`Fixture report ${marker} for the declared UI state.`);
    await page.keyboard.press("Escape");
  };

  await importReport(model.fingerprint, "current-claim");
  await expect(obligations).toContainText("Report says current; review freshness is unknown");
  await expect(obligations).toContainText("Imported report · review unknown · report says current");
  const consumer = obligations.getByRole("button", { name: `Open consumer ${consumerPath}` });
  await consumer.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("node-path")).toContainText(consumerPath);

  await importReport("stale-config-fingerprint", "stale");
  await expect(obligations).toContainText("Stale report evidence");
  await expect(obligations).toContainText("Imported report · review stale · report says current");
});
