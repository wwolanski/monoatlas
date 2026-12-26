/*
 * @scenario-id explorer-testing-report
 * @targets application:web
 * @scenario Developer reviews a saved MonoAtlas test gate report in the web app.
 * @flow Structure page → testing report panel → select JSON report → inspect status and suite scope.
 * @expect The panel shows suite ownership, runner, expected location and gaps while preserving unverified provenance.
 */
import { expect, test } from "./test-fixtures.ts";

test("imports a MonoAtlas gate projection and marks unverified evidence as not accepted", async ({ page }) => {
  await page.goto("/structure");
  await page.getByRole("button", { name: "Testing report" }).click();
  await page.getByLabel("MonoAtlas testing JSON report").setInputFiles({
    name: "gate-report.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      apiVersion: "monoatlas.test-gate/v1", status: "passed", passed: true,
      fingerprint: { algorithm: "sha256", value: "abc123" },
      freshness: { status: "current" }, provenance: { trust: "local" },
      gateId: "ci", suites: [{ suiteId: "checkout", owner: "application:client", level: "e2e", runner: "playwright",
        status: "passed", variantId: "chromium", expectedLocation: "apps/client/tests/e2e",
        participants: [{ owner: "application:server", kind: "mock" }], observedCases: 3, fingerprint: "abc123", reasons: [] }],
      runs: [{ apiVersion: "monoatlas.test-run/v1", runId: "run-1",
        scope: { suiteId: "checkout", variantId: "chromium", shard: "1/1" },
        execution: { status: "completed" }, fingerprint: { algorithm: "sha256", value: "abc123" }, inputsUnchanged: true,
        discovery: { level: "dynamic", expectedFiles: ["tests/checkout.e2e.test.js", "tests/missing.e2e.test.js"],
          selectedFiles: ["tests/checkout.e2e.test.js"], cases: [{ id: "case-1", file: "tests/checkout.e2e.test.js" }] },
        attempts: [{ caseId: "case-1", attempt: 1, status: "failed", file: "tests/checkout.e2e.test.js" },
          { caseId: "case-1", attempt: 2, status: "passed", file: "tests/checkout.e2e.test.js" },
          { caseId: "case-2", attempt: 1, status: "skipped", file: "tests/checkout.e2e.test.js" },
          { caseId: "case-3", attempt: 1, status: "passed", file: "tests/checkout.e2e.test.js" }] }],
      static: { capabilities: { discovery: { status: "observed" }, execution: "not-run" },
        findings: [{ ruleId: "TEST-028", status: "violation", details: "A test file was not selected." }] },
      coverage: [{ owner: "application:client", suiteId: "checkout", variantId: "chromium",
        status: "unavailable", metrics: { lines: null }, missing: ["apps/client/src/checkout.ts"] }],
      requirements: { status: "insufficient", requirements: [{ id: "ORDERS-CHECKOUT", passed: false,
        linkedTests: ["tests/checkout.e2e.test.js"], activeTests: ["tests/checkout.e2e.test.js"], reviewed: false,
        reviewRequired: true, reviewStatus: "unreviewed" }] },
      findings: [],
    })),
  });

  await expect(page.getByText("Report claims passed; uploaded provenance has not been verified")).toBeVisible();
  await expect(page.getByText("Reported freshness: current (reported) · Provenance: unverified upload (report says local)")).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "Testing report" });
  const suiteRow = dialog.getByRole("row", { name: /^checkout Expected:/ });
  await expect(suiteRow.getByRole("cell", { name: "application:client e2e", exact: true })).toBeVisible();
  await expect(suiteRow.getByRole("rowheader")).toContainText("apps/client/tests/e2e");
  await expect(dialog.getByRole("list", { name: "Suite participants" })).toContainText("application:server (mock)");
  await expect(suiteRow.getByRole("cell", { name: "chromium Shard: 1/1", exact: true })).toBeVisible();
  await expect(page.getByText(/Unknown unassigned · 1 undiscovered/)).toBeVisible();
  await expect(page.getByText("3 cases")).toBeVisible();
  await expect(page.getByText("1 skipped")).toBeVisible();
  await expect(page.getByText("1 flaky · Unknown quarantined")).toBeVisible();
  await expect(page.getByText("ORDERS-CHECKOUT: insufficient; 1 linked, 1 active, review pending")).toBeVisible();
  await expect(page.getByText(/application:client · checkout\/chromium: unavailable/)).toBeVisible();
  await expect(dialog.getByText("TEST-028", { exact: true })).toBeVisible();
  await dialog.getByRole("link", { name: "Open this operation in the testing workspace" }).click();
  await expect(page).toHaveURL(/\/operations\?.*format=json/);
  await expect(page.getByRole("combobox", { name: "Testing operation" })).toHaveValue("run");
  await page.getByText(/^More options/).click();
  await expect(page.getByRole("textbox", { name: "--gate" })).toHaveValue("ci");
});
