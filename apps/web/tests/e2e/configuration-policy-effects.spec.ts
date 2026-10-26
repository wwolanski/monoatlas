import { expect, test } from "@playwright/test";

test("opens the exact decision as a sidebar page and reveals checks and limits on demand", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  const trigger = configuration.getByRole("button", { name: "Policy effects for Presentation hooks placement", exact: true });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const effects = configuration.getByRole("region", { name: "Policy effects for Presentation hooks placement", exact: true });
  await expect(effects.getByRole("heading", { name: "Presentation hooks placement", exact: true })).toBeFocused();
  await expect(configuration.getByRole("tablist", { name: "Configuration categories", exact: true })).toBeHidden();
  await expect(effects).toContainText("UI hooks boundary");
  await expect(effects).toContainText("Feature: orders");
  await expect(effects.getByRole("article")).toHaveCount(4);
  await expect(effects.getByRole("article", { name: "Presentation hook responsibility", exact: true })).toContainText("Defines policy");
  await expect(effects.getByRole("article", { name: "Presentation hook responsibility", exact: true })).toContainText("Sets scope");
  const localState = effects.getByRole("article", { name: "React local state ownership", exact: true });
  await expect(localState).toContainText("Sets scope");
  await expect(effects.getByRole("article", { name: "Presentation hook local state", exact: true })).toContainText("Sets scope");
  await expect(localState.getByRole("heading", { name: "Conditions", exact: true })).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("decision-effects.png"), animations: "disabled" });

  await localState.getByText("Inputs & conditions", { exact: true }).click();
  await expect(localState.getByRole("heading", { name: "Conditions", exact: true })).toBeVisible();
  await expect(localState).toContainText("Presentation hooks placement");
  await expect(localState).toContainText("UI hooks boundary");
  const checksTab = effects.getByRole("tab", { name: /^Linked checks/ });
  await checksTab.focus();
  await page.keyboard.press("Enter");
  const checks = effects.getByRole("tabpanel", { name: /^Linked checks/ });
  await expect(checks).toBeVisible();
  const rows = checks.locator(".configuration-policy-check");
  await expect(rows).toHaveCount(4);
  await expect(checks.locator('.configuration-policy-check[data-rule-id="STATE-012"]')).toContainText("Presentation hook local state");
  const hookCheck = checks.locator('.configuration-policy-check[data-rule-id="PLACEMENT-001"]');
  await expect(hookCheck).toHaveCount(1);
  await expect(hookCheck.getByText("What this check covers", { exact: true })).toBeVisible();
  await expect(hookCheck).toContainText("Presentation hook responsibility");
  const limit = hookCheck.getByText("Arbitrary wrapper semantics and hook responsibility require review.", { exact: true });
  await expect(limit).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("linked-checks.png"), animations: "disabled" });
  await hookCheck.getByText("What this check covers", { exact: true }).click();
  await expect(limit).toBeVisible();
  const back = configuration.getByRole("button", { name: "Back to configuration", exact: true });
  const backBounds = await back.boundingBox();
  const panelBounds = await configuration.boundingBox();
  expect(backBounds!.x).toBeGreaterThan(panelBounds!.x + panelBounds!.width / 2);
  expect(backBounds!.y).toBeLessThan(140);
  await back.focus();
  await page.keyboard.press("Enter");
  await expect(effects).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(configuration.getByRole("tab", { name: "UI", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("previews mapper placement with one changed row per requirement and readable scope changes", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  const model = configuration.getByRole("combobox", { name: "Presentation model placement", exact: true });
  if (!(await model.textContent())?.includes("Model directory")) {
    await model.click();
    await page.getByRole("radiogroup", { name: "Presentation model placement", exact: true }).getByRole("radio", { name: "Model directory", exact: true }).click();
  }
  const decision = configuration.locator('[data-decision-id="ui-model-mappers"]');
  const trigger = decision.getByRole("button", { name: "Policy effects for Presentation mapper placement", exact: true });
  await trigger.click();
  const policy = configuration.getByRole("region", { name: "Policy effects for Presentation mapper placement", exact: true });
  await expect(policy.locator('.configuration-policy-option[aria-current="true"]')).toContainText("Beside models");
  await policy.getByRole("radio", { name: "Beside models", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(policy.getByRole("radio", { name: "Mapper directory", exact: true })).toBeFocused();
  await expect(policy.locator('.configuration-policy-option[data-selected="true"]')).toContainText("Mapper directory");
  await expect(policy.getByRole("status")).toContainText("Configuration unchanged");
  const checks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  const purity = checks.locator('.configuration-policy-check[data-rule-id="PURITY-002"]');
  const boundary = checks.locator('.configuration-policy-check[data-rule-id="BOUNDARY-033"]');
  await expect(purity).toHaveCount(1);
  await expect(boundary).toHaveCount(1);
  for (const row of [purity, boundary]) {
    await expect(row).toContainText("Mapper directory");
    await expect(row.locator('[aria-label="Changed locations"]')).toContainText("ui/model/mappers");
    const parameters = row.locator('[aria-label="Changed parameters"]');
    await expect(parameters).toContainText("Presentation mapper placement");
    await expect(parameters).toContainText("Beside models");
    await expect(parameters).toContainText("Mapper directory");
    await expect(row).not.toContainText("Not set");
    await expect(row).not.toContainText("Not resolved");
    for (const parameter of await parameters.locator("div").all()) {
      const before = await parameter.locator("dd > span").first().innerText();
      const after = await parameter.locator("dd > strong").innerText();
      expect(before).not.toBe(after);
    }
  }
  await expect(purity).not.toContainText("Beside models → Beside models");
  await expect(boundary).not.toContainText("Beside models → Beside models");
  await expect(checks.locator('.configuration-policy-check[data-rule-id="PURITY-002"]')).toHaveCount(1);
  await expect(checks.locator('.configuration-policy-check[data-rule-id="BOUNDARY-033"]')).toHaveCount(1);
  await purity.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("mapper-directory-preview.png"), animations: "disabled" });
});

test("restores scroll and focus and keeps the policy page scoped to the selected feature", async ({ page }) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("textbox", { name: "New feature name", exact: true }).fill("billing");
  await configuration.getByRole("button", { name: "Add feature", exact: true }).click();
  await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("orders");
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  await configuration.getByRole("combobox", { name: "React local state policy", exact: true }).click();
  await page.getByRole("radio", { name: "Components + presentation hooks", exact: true }).click();
  const trigger = configuration.getByRole("button", { name: "Policy effects for React local state policy", exact: true });
  await trigger.scrollIntoViewIfNeeded();
  const ui = configuration.getByRole("tabpanel", { name: "UI", exact: true });
  const scrollTop = await ui.evaluate((element) => element.scrollTop);
  expect(scrollTop).toBeGreaterThan(0);
  await trigger.click();
  const effects = configuration.getByRole("region", { name: "Policy effects for React local state policy", exact: true });
  await expect(effects).toContainText("Feature: orders");
  await expect(effects.locator('.configuration-policy-option[aria-current="true"]')).toContainText("Components + presentation hooks");
  await configuration.getByRole("button", { name: "Back to configuration", exact: true }).click();
  await expect(trigger).toBeFocused();
  expect(await ui.evaluate((element) => element.scrollTop)).toBe(scrollTop);
  await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("billing");
  await trigger.click();
  await expect(effects).toContainText("Feature: billing");
  await expect(effects.locator('.configuration-policy-option[aria-current="true"]')).toContainText("Components only");
  await expect(effects).not.toContainText("orders");
});

test("leaves the policy page when an inspector link targets another configuration decision", async ({ page }) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  const path = "client/src/features/orders/ui/providers/ui-state";
  await page.getByRole("textbox", { name: "Search structure", exact: true }).fill(path);
  await page.getByRole("button", { name: `Inspect ${path}`, exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector", exact: true });
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  await inspector.getByRole("button", { name: "Why STATE-002 applies", exact: true }).click();
  await configuration.getByRole("button", { name: "Policy effects for Presentation hooks placement", exact: true }).click();
  await expect(configuration.getByRole("region", { name: "Policy effects for Presentation hooks placement", exact: true })).toBeVisible();
  await inspector.getByRole("button", { name: "Configure Shared UI state implementation", exact: true }).click();
  await expect(configuration.getByRole("region", { name: /^Policy effects for/ })).toHaveCount(0);
  await expect(configuration.getByRole("tab", { name: "State", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(configuration.getByRole("combobox", { name: "Shared UI state implementation", exact: true })).toBeFocused();
});
