/*
 * @scenario-id web-configuration-policy-effects
 * @targets application:web
 * @scenario opens policy effects beside configuration and reveals checks and limits on demand
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect opens policy effects beside configuration and reveals checks and limits on demand
 */

import { expect, test } from "@playwright/test";
import { setSwitchState } from "./helpers.js";

test("opens policy effects beside configuration and reveals checks and limits on demand", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  const trigger = configuration.getByRole("button", { name: "Policy effects for Presentation hooks placement", exact: true });
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger.locator(`:scope > svg`)).toHaveCSS("transform", "none");
  const tree = page.getByTestId("file-tree");
  const treeWidthBefore = (await tree.boundingBox())!.width;
  await trigger.focus();
  await page.keyboard.press("Enter");
  const effects = configuration.getByRole("region", { name: "Policy effects for Presentation hooks placement", exact: true });
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(trigger.locator(`:scope > svg`)).toHaveCSS("transform", "matrix(-1, 0, 0, -1, 0, 0)");
  await expect(effects.getByRole("heading", { name: "Presentation hooks placement", exact: true })).toBeFocused();
  await expect(configuration.getByRole("tablist", { name: "Configuration categories", exact: true })).toBeVisible();
  const shell = configuration.getByTestId("configuration-shell");
  await expect(shell).toHaveAttribute("data-policy-focused", "true");
  await expect(configuration.getByTestId("configuration-rail")).toHaveAttribute("inert", "");
  await expect(configuration.getByTestId("configuration-rail")).toHaveAttribute("data-policy-muted", "true");
  const focusedDecision = configuration.locator(`[data-decision-id="ui-hooks"]`);
  await expect(focusedDecision).toHaveAttribute("data-policy-focused", "true");
  await expect(focusedDecision).not.toHaveAttribute("inert", "");
  const unrelatedDecision = configuration.locator(`[data-decision-id="ui-local-state"]`);
  await expect(unrelatedDecision).toHaveAttribute("data-policy-muted", "true");
  await expect(unrelatedDecision).toHaveAttribute("inert", "");
  await expect(unrelatedDecision.locator(`[role="combobox"]`)).toBeVisible();
  await expect.poll(async () => {
    const configBounds = await configuration.getByTestId("configuration-shell").boundingBox();
    const effectsBounds = await configuration.getByTestId("configuration-policy-panel").boundingBox();
    return Math.abs(effectsBounds!.x - (configBounds!.x + configBounds!.width));
  }).toBeLessThan(1);
  expect(await page.getByRole("dialog").count()).toBe(0);
  await expect(effects.getByRole("radiogroup")).toHaveCount(0);
  await expect.poll(async () => (await tree.boundingBox())!.width).toBeLessThan(treeWidthBefore);
  const treeWidthOpen = (await tree.boundingBox())!.width;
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
  const rows = checks.locator(`[data-testid='configuration-policy-check']`);
  await expect(rows).toHaveCount(4);
  await expect(checks.locator(`[data-testid='configuration-policy-check'][data-rule-id="STATE-012"]`)).toContainText("Presentation hook local state");
  const hookCheck = checks.locator(`[data-testid='configuration-policy-check'][data-rule-id="PLACEMENT-001"]`);
  await expect(hookCheck).toHaveCount(1);
  await expect(hookCheck.getByText("What this check covers", { exact: true })).toBeVisible();
  await expect(hookCheck).toContainText("Presentation hook responsibility");
  const limit = hookCheck.getByText("Arbitrary wrapper semantics and hook responsibility require review.", { exact: true });
  await expect(limit).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("linked-checks.png"), animations: "disabled" });
  await hookCheck.getByText("What this check covers", { exact: true }).click();
  await expect(limit).toBeVisible();
  await trigger.click();
  await expect(effects).toHaveCount(0);
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger.locator(`:scope > svg`)).toHaveCSS("transform", "none");
  await expect(shell).not.toHaveAttribute("data-policy-focused", "true");
  await expect(configuration.getByTestId("configuration-rail")).not.toHaveAttribute("inert", "");
  await expect(configuration.getByTestId("configuration-rail")).not.toHaveAttribute("data-policy-muted", "true");
  await expect(unrelatedDecision).not.toHaveAttribute("data-policy-muted", "true");
  await expect.poll(async () => (await tree.boundingBox())!.width).toBeGreaterThan(treeWidthOpen);
  await expect.poll(async () => Math.abs((await tree.boundingBox())!.width - treeWidthBefore)).toBeLessThan(2);
  await expect(trigger).toBeFocused();
  await expect(configuration.getByRole("tab", { name: "UI", exact: true })).toHaveAttribute("aria-selected", "true");
  await trigger.click();
  await expect(effects).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await configuration.getByRole("button", { name: "Close policy effects", exact: true }).click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();
});

test("compares mapper placement with one changed row per requirement and readable scope changes", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  const model = configuration.getByRole("combobox", { name: "Presentation model placement", exact: true });
  if (!(await model.textContent())?.includes("Model directory")) {
    await model.click();
    await page.getByRole("radiogroup", { name: "Presentation model placement", exact: true }).getByRole("radio", { name: "Model directory", exact: true }).click();
  }
  const decision = configuration.locator(`[data-decision-id="ui-model-mappers"]`);
  const trigger = decision.getByRole("button", { name: "Policy effects for Presentation mapper placement", exact: true });
  await trigger.click();
  const policy = configuration.getByRole("region", { name: "Policy effects for Presentation mapper placement", exact: true });
  const control = decision.getByRole("combobox", { name: "Presentation mapper placement", exact: true });
  await control.click();
  await page.getByRole("radiogroup", { name: "Presentation mapper placement", exact: true }).getByRole("radio", { name: "Mapper directory", exact: true }).click();
  await expect(control).toContainText("Mapper directory");
  const checks = policy.getByRole("tabpanel", { name: /^Linked checks/ });
  const purity = checks.locator(`[data-testid='configuration-policy-check'][data-rule-id="PURITY-002"]`);
  const boundary = checks.locator(`[data-testid='configuration-policy-check'][data-rule-id="BOUNDARY-033"]`);
  await expect(purity).toHaveCount(1);
  await expect(boundary).toHaveCount(1);
  for (const row of [purity, boundary]) {
    await expect(row).toContainText("Mapper directory");
    await expect(row.locator(`[aria-label="Changed locations"]`)).toContainText("ui/model/mappers");
    const parameters = row.locator(`[aria-label="Changed parameters"]`);
    await expect(parameters).toContainText("Presentation mapper placement");
    await expect(parameters).toContainText("Beside models");
    await expect(parameters).toContainText("Mapper directory");
    await expect(row).not.toContainText("Not set");
    await expect(row).not.toContainText("Not resolved");
    for (const parameter of await parameters.locator(`div`).all()) {
      const before = await parameter.locator(`dd > span`).first().innerText();
      const after = await parameter.locator(`dd > strong`).innerText();
      expect(before).not.toBe(after);
    }
  }
  await expect(purity).not.toContainText("Beside models → Beside models");
  await expect(boundary).not.toContainText("Beside models → Beside models");
  await expect(checks.locator(`[data-testid='configuration-policy-check'][data-rule-id="PURITY-002"]`)).toHaveCount(1);
  await expect(checks.locator(`[data-testid='configuration-policy-check'][data-rule-id="BOUNDARY-033"]`)).toHaveCount(1);
  await purity.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("mapper-directory-preview.png"), animations: "disabled" });
});

test("keeps configuration available and scopes policy effects to the selected feature", async ({ page }) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("textbox", { name: "New feature name", exact: true }).fill("billing");
  await configuration.getByRole("button", { name: "Add feature", exact: true }).click();
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("orders");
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
  await expect(configuration.getByRole("combobox", { name: "React local state policy", exact: true })).toBeVisible();
  await expect(effects.locator(`[data-testid='configuration-policy-current-choice']`)).toContainText("Components + presentation hooks");
  await configuration.getByRole("button", { name: "Close policy effects", exact: true }).click();
  await expect(trigger).toBeFocused();
  expect(await ui.evaluate((element) => element.scrollTop)).toBe(scrollTop);
  await configuration.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("billing");
  await trigger.click();
  await expect(effects).toContainText("Feature: billing");
  await expect(effects.locator(`[data-testid='configuration-policy-current-choice']`)).toContainText("Components only");
  await expect(effects).not.toContainText("orders");
});

test("leaves the policy page when an inspector link targets another configuration decision", async ({ page }) => {
  await page.goto("/structure.html");
  await page.getByRole("tab", { name: "State", exact: true }).click();
  await setSwitchState(page, "Feature UI state", true);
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
