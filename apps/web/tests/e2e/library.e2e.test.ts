/*
 * @scenario-id explorer-catalog-share-and-inspect
 * @targets application:web
 * @scenario developers share a selected registry rule, retain catalog facets, and open repository rule inspection
 * @flow Rules page URL → select rule → reload/back → apply facets → inspect workspace or provider rule
 * @expect Selection and filters restore from the URL, and inspection links open accepted Operations forms.
 */

import { expect, test } from "./test-fixtures.ts";

test("browses and reopens an Architecture subcategory", async ({ page }) => {
  await page.goto("/rules");
  const categories = page.getByRole("navigation", { name: "Filter rules by category" });
  const subcategories = categories.getByRole("group", { name: "Architecture subcategories" });
  await expect(subcategories).toBeVisible();
  await categories.getByRole("button", { name: "Collapse Architecture" }).click();
  await expect(subcategories).toBeHidden();
  await expect(categories.getByRole("button", { name: /^All rules/ })).toHaveAttribute("aria-pressed", "true");
  await categories.getByRole("button", { name: "Expand Architecture" }).click();
  await expect(subcategories).toBeVisible();
  await categories.getByRole("button", { name: /^Architecture/ }).click();
  const scheduledJobs = subcategories.getByRole("button", { name: /^Scheduled jobs/ });
  await scheduledJobs.click();
  const rules = page.getByRole("list", { name: "Rules catalog" });
  await expect(rules.getByRole("button", { name: /SCHEDULE-001/ })).toBeVisible();
  await expect(rules.getByRole("button", { name: /WORKER-001/ })).toHaveCount(0);
  await expect(page).toHaveURL(/[?&]category=architecture%2Fscheduled-jobs/);
  await page.reload();
  await expect(scheduledJobs).toHaveAttribute("aria-pressed", "true");
  await expect(rules.getByRole("button", { name: /SCHEDULE-001/ })).toBeVisible();
  await subcategories.getByRole("button", { name: /^Queue workers/ }).click();
  await expect(rules.getByRole("button", { name: /WORKER-001/ })).toBeVisible();
  await expect(rules.getByRole("button", { name: /SCHEDULE-001/ })).toHaveCount(0);
});

test("shares a selected rule without searching and restores filters after reload and back", async ({ page, context }) => {
  await page.goto("/rules?rule=API-001&q=&kind=rule&severity=error");
  const search = page.getByRole("textbox", { name: "Search by topic or rule ID" });
  await expect(search).toHaveValue("");
  await expect(page.getByRole("button", { name: /API-001/ })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: /API-002/ }).press("Enter");
  await expect(page).toHaveURL(/rule=API-002/);
  await expect(page).toHaveURL(/q=/);
  await expect(search).toHaveValue("");
  await page.reload();
  await expect(search).toHaveValue("");
  await expect(page.getByRole("button", { name: /API-002/ })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: /API-003/ }).press("Enter");
  await page.goBack();
  await expect(page.getByRole("button", { name: /API-002/ })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("combobox", { name: "Filter by entry kind" }).selectOption("project-validation");
  await expect(page).toHaveURL(/kind=project-validation/);
  await expect(page.getByRole("button", { name: /TYPECHECK-001/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /API-002/ })).toHaveCount(0);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy link" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
});

test("routes rule inspection links into accepted workspace and provider forms", async ({ page }) => {
  await page.goto("/rules?rule=API-001&q=");
  await page.getByRole("tab", { name: "Technical" }).click();
  const workspaceLink = page.getByRole("link", { name: "Inspect a workspace rule" });
  const providerLink = page.getByRole("link", { name: /^Inspect / }).nth(1);
  const workspaceHref = await workspaceLink.getAttribute("href") ?? "";
  const providerHref = await providerLink.getAttribute("href") ?? "";
  await expect(workspaceLink).toHaveAttribute("href", /command=inspect-rule.*form=workspace/);
  await expect(providerLink).toHaveAttribute("href", /command=inspect-rule.*form=provider.*--provider-rule=/);

  await page.goto(workspaceHref);
  await expect(page.getByRole("combobox", { name: "Command form" })).toHaveValue("workspace");
  await expect(page.getByRole("textbox", { name: "--workspace" })).toBeVisible();

  await page.goto(providerHref);
  await expect(page.getByRole("combobox", { name: "Command form" })).toHaveValue("provider");
  const providerRule = new URL(providerHref, page.url()).searchParams.get("--provider-rule");
  await expect(page.getByRole("textbox", { name: "--provider-rule" })).toHaveValue(providerRule ?? "");
});

test("explains global rule qualification and recognition limits in the inspector", async ({ page }) => {
  await page.goto("/rules?rule=API-001&q=");
  const inspector = page.getByRole("complementary", { name: "Rule inspector" });
  await expect(inspector.getByText("Global qualification")).toBeVisible();
  await inspector.getByText("Possible profiles").click();
  await expect(inspector.getByText("Client, Server, Packages", { exact: true })).toBeVisible();
  const checks = inspector.getByText("Required checks and recognition limits");
  await checks.click();
  await expect(inspector.locator("code").first()).toBeVisible();
});

test("filters rules by any selected target and preserves every icon on matching rules", async ({ page }) => {
  await page.goto("/rules?rule=BOUNDARY-039&q=");
  const toggle = page.getByRole("switch", { name: "Show applicability" });
  const settings = page.getByRole("button", { name: "Filter by applicability" });
  const rows = page.getByRole("list", { name: "Rules catalog" }).getByRole("button");
  const shared = rows.filter({ hasText: "BOUNDARY-039" });
  const server = rows.filter({ hasText: "SCHEDULE-001" });
  await expect(toggle).toBeChecked();
  await expect(shared.getByTitle("Repository only")).toHaveCount(0);
  await expect(server).toBeVisible();
  const count = await rows.count();
  await settings.click();
  await page.getByRole("menuitemcheckbox", { name: "Server" }).click();
  await page.keyboard.press("Escape");
  await expect(server).toHaveCount(0);
  expect(await rows.count()).toBeLessThan(count);
  await expect(shared).toHaveAttribute("aria-pressed", "true");
  for (const label of ["Client", "Server", "Packages"]) await expect(shared.getByTitle(label)).toBeVisible();
  for (const label of ["Client", "Server", "Packages"]) await expect(shared.getByText(label, { exact: true })).toBeHidden();

  await toggle.click();
  await expect(settings).toBeDisabled();
  await expect(rows).toHaveCount(count);
  await expect(shared.getByTitle("Client")).toHaveCount(0);
  await page.reload();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(server).toHaveCount(0);
  await settings.click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Server" })).not.toBeChecked();
  for (const name of ["Client", "Packages"]) await page.getByRole("menuitemcheckbox", { name }).click();
  await page.keyboard.press("Escape");
  await expect(shared).toHaveCount(0);
  await expect(rows.first().getByTitle("Repository only")).toBeVisible();
  await expect(rows.filter({ hasNot: page.getByTitle("Repository only") })).toHaveCount(0);
  await settings.click();
  await page.getByRole("menuitemcheckbox", { name: "Repository only" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("No rules match these filters.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(rows).toHaveCount(count);
});

test("uses the same workspace icons and colors in Rules, Structure and the add dialog", async ({ page }) => {
  const workspaces = [
    { label: "Client", kind: "react-client", icon: "monitor" },
    { label: "Server", kind: "node-server", icon: "server" },
    { label: "Packages", kind: "package", icon: "package" },
  ];
  await page.goto("/structure");
  await page.getByRole("button", { name: "Add application or package" }).click();
  const colors = new Map<string, string>();
  for (const { kind, icon } of workspaces) {
    const mark = page.getByRole("dialog").locator(`[data-kind="${kind}"] .lucide-${icon}`);
    await expect(mark).toBeVisible();
    colors.set(kind, await mark.evaluate((svg) => getComputedStyle(svg).stroke));
  }
  expect(new Set(colors.values()).size).toBe(3);
  await page.keyboard.press("Escape");
  const client = page.locator('[data-workspace-kind="react-client"] .lucide-monitor').first();
  await expect(client).toHaveCSS("stroke", colors.get("react-client")!);

  await page.goto("/rules?rule=BOUNDARY-039&q=");
  const row = page.getByRole("button", { name: /BOUNDARY-039/ }).first();
  for (const { label, kind, icon } of workspaces) {
    await expect(row.getByTitle(label).locator(`.lucide-${icon}`)).toHaveCSS("stroke", colors.get(kind)!);
  }
});

test("uses compact profile icons through Full HD and shows labels above it", async ({ page }) => {
  await page.goto("/rules?rule=BOUNDARY-039");
  const row = page.getByRole("list", { name: "Rules catalog" }).getByRole("button", { name: /BOUNDARY-039/ });
  await page.setViewportSize({ width: 1920, height: 1080 });
  for (const profile of ["Client", "Server", "Packages"]) {
    await expect(row.getByTitle(profile).locator("svg")).toBeVisible();
    await expect(row.getByText(profile, { exact: true })).toBeHidden();
  }
  await page.setViewportSize({ width: 1921, height: 1080 });
  for (const profile of ["Client", "Server", "Packages"]) await expect(row.getByText(profile, { exact: true })).toBeVisible();
});
