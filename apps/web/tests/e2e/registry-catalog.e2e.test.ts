/*
 * @scenario-id registry-catalog-share-and-inspect
 * @targets application:web
 * @scenario developers share a selected registry rule, retain catalog facets, and open repository rule inspection
 * @flow Rules page URL → select rule → reload/back → apply facets → inspect workspace or provider rule
 * @expect Selection and filters restore from the URL, and inspection links open accepted Operations forms.
 */

import { expect, test } from "@playwright/test";

test("shares a selected rule without searching and restores filters after reload and back", async ({ page, context }) => {
  await page.goto("/index.html?rule=API-001&q=&kind=rule&severity=error");
  const search = page.getByRole("searchbox", { name: "Search rules" });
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

  await page.getByRole("combobox", { name: "Entry type" }).click();
  await page.getByRole("option", { name: "Project validations" }).click();
  await expect(page).toHaveURL(/kind=project-validation/);
  await expect(page.getByRole("button", { name: /TYPECHECK-001/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /API-002/ })).toHaveCount(0);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy link" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
});

test("routes rule inspection links into accepted workspace and provider forms", async ({ page }) => {
  await page.goto("/index.html?rule=API-001&q=");
  await page.getByRole("tab", { name: "Technical details" }).click();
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
