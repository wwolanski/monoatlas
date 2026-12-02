/*
 * @scenario-id web-policy-projection
 * @targets application:web
 * @scenario keeps the local-state function-role condition under both policies with unchanged folders and STATE-011
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect keeps the local-state function-role condition under both policies with unchanged folders and STATE-011
 */

import { expect, test } from "@playwright/test";
import { selectRepositorySeedSettings, setSwitchState } from "./helpers.js";

import type { Locator, Page } from "@playwright/test";

const ui = "client/src/features/orders/ui";
const localState = "React local state policy";
const localStateEffect = "React local state ownership";
const row = (page: Page, path: string) => page.getByRole("button", { name: `Inspect ${path}`, exact: true }).locator(`..`);
const projection = (page: Page) => page.getByRole("region", { name: "Policy projection", exact: true });

async function category(page: Page, name: string): Promise<void> {
  await page.getByRole("tablist", { name: "Configuration categories" }).getByRole("tab", { name, exact: true }).click();
}

async function choose(page: Page, label: string, value: string): Promise<void> {
  const trigger = page.getByRole("combobox", { name: label, exact: true });
  if ((await trigger.textContent())?.trim() === value) return;
  await trigger.click();
  await page.getByRole("radiogroup", { name: label, exact: true }).getByRole("radio", { name: value, exact: true }).click();
  await expect(trigger).toContainText(value);
}

async function expandLatestEdit(history: Locator): Promise<Locator> {
  const edit = history.getByRole("button", { name: /^Inspect edit \d+$/ }).first();
  await edit.click();
  await expect(edit).toHaveAttribute("aria-expanded", "true");
  const detailsId = await edit.getAttribute("aria-controls");
  const details = history.locator(`[id="${detailsId}"]`);
  const revision = (await edit.getAttribute("aria-label"))?.match(/^Inspect edit (\d+)$/)?.[1];
  await expect(details.getByRole("table", { name: `Affected contracts for edit ${revision}`, exact: true })).toBeVisible();
  return details;
}

async function showPolicyEffect(page: Page, categoryName: string, decisionId: string, decisionLabel: string, effectLabel: string): Promise<void> {
  await category(page, categoryName);
  const decision = page.locator(`[data-decision-id="${decisionId}"]`);
  await decision.getByRole("button", { name: `Policy effects for ${decisionLabel}`, exact: true }).click();
  const effects = page.getByRole("region", { name: `Policy effects for ${decisionLabel}`, exact: true });
  const show = effects.getByRole("button", { name: `Show ${effectLabel} in structure`, exact: true });
  await show.focus();
  await page.keyboard.press("Enter");
  await expect(projection(page)).toContainText(effectLabel);
  await page.getByRole("complementary", { name: "Configuration" }).getByRole("button", { name: "Close policy effects", exact: true }).click();
}

async function showLocalState(page: Page): Promise<void> {
  await showPolicyEffect(page, "UI", "ui-hooks", "Presentation hooks placement", localStateEffect);
}

async function inspect(page: Page, path: string): Promise<void> {
  await page.getByRole("textbox", { name: "Search structure" }).fill(path);
  await page.getByRole("button", { name: `Inspect ${path}`, exact: true }).click();
}

async function openRuleExplanation(inspector: Locator, ruleId: string) {
  const checks = inspector.getByRole("tabpanel", { name: "Checks" });
  await expect(checks.locator(`details`).filter({ hasText: `Why ${ruleId} applies` })).toHaveCount(0);
  await expect(checks.getByText(`Why ${ruleId} applies`, { exact: true })).toHaveCount(0);
  await checks.getByRole("button", { name: `Why ${ruleId} applies`, exact: true }).click();
  await inspector.getByRole("tab", { name: "Rule inspector", exact: true }).click();
  return inspector.locator(`[data-testid='rule-inspector-content']`);
}

test("keeps the local-state function-role condition under both policies with unchanged folders and STATE-011", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  await category(page, "UI");
  await choose(page, "Presentation model placement", "Model directory");
  await category(page, "State");
  await setSwitchState(page, "Feature UI state", true);
  await selectRepositorySeedSettings(page);
  await page.getByLabel("Seed target application", { exact: true }).selectOption("client");
  await page.getByLabel("Seed target feature", { exact: true }).selectOption("orders");
  await page.getByRole("checkbox", { name: "Include Product filters example for orders", exact: true }).check();
  await page.getByLabel("Active owner", { exact: true }).selectOption("client");
  await category(page, "UI");
  await choose(page, localState, "Components only");
  await expect(page.getByRole("combobox", { name: "Presentation hooks placement", exact: true })).toHaveCount(0);
  await showPolicyEffect(page, "UI", "ui-hooks", "Presentation hooks placement", localStateEffect);
  await inspect(page, `${ui}/components/_product-list.example.tsx`);
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  const explanation = await openRuleExplanation(inspector, "STATE-011");
  await expect(explanation).toContainText("A hook in the component directory remains a hook; function kind is required.");
  await expect(explanation.getByRole("button", { name: "Control status for STATE-011: Not run", exact: true })).toBeVisible();
  await expect(row(page, `${ui}/components/_product-list.example.tsx`)).toHaveAttribute("data-policy-permission", "conditional");
  const conditional = row(page, `${ui}/components/_product-list.example.tsx`).locator(`[data-policy-status][tabindex="0"]`).filter({ hasText: "Conditional" });
  await conditional.hover();
  const conditionalTooltip = page.locator(`[data-testid='projection-status-tooltip']`);
  await expect(conditionalTooltip).toContainText(localStateEffect);
  await expect(conditionalTooltip).toContainText("Requires a recognized component or presentation hook in its assigned UI boundary.");
  await explanation.getByText("A hook in the component directory remains a hook; function kind is required.", { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("components-condition.png"), animations: "disabled" });
  const paths = await page.getByTestId("file-select").evaluateAll((entries) => entries.map((entry) => entry.getAttribute("aria-label")));

  await choose(page, localState, "Components + presentation hooks");
  const contractChanges = page.getByRole("button", { name: "Contract changes", exact: true });
  await contractChanges.click();
  const history = page.getByRole("dialog", { name: "Contract changes", exact: true });
  await expect(history.getByRole("table", { name: "Contract change history", exact: true })).toBeVisible();
  const editDetails = await expandLatestEdit(history);
  const change = editDetails.getByRole("button", { name: /^Inspect Presentation hook local state change \d+$/ }).first();
  await change.click();
  await expect(change).toHaveAttribute("aria-expanded", "true");
  const detailsId = await change.getAttribute("aria-controls");
  const changeDetails = editDetails.locator(`[id="${detailsId}"]`);
  await expect(changeDetails).toContainText("Components only");
  await expect(changeDetails).toContainText("Components + presentation hooks");
  await page.keyboard.press("Escape");
  await expect(history).toHaveCount(0);
  await expect(explanation).toContainText("A hook in the component directory remains a hook; function kind is required.");
  await expect(explanation.getByRole("button", { name: "Control status for STATE-011: Not run", exact: true })).toBeVisible();
  await expect(projection(page)).not.toContainText("components-and-hooks");
  await expect(page.getByTestId("file-select")).toHaveCount(paths.length);
  expect(await page.getByTestId("file-select").evaluateAll((entries) => entries.map((entry) => entry.getAttribute("aria-label")))).toEqual(paths);
  await explanation.getByText("A hook in the component directory remains a hook; function kind is required.", { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("presentation-hooks-condition.png"), animations: "disabled" });
  const close = page.getByRole("button", { name: "Clear policy projection", exact: true });
  await close.focus();
  await page.keyboard.press("Enter");
  await expect(projection(page)).toHaveCount(0);
});

test("keeps state bindings outside ordinary hook permissions and explains mixed parents with ordinary hooks in ui/hooks", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  await page.getByRole("tab", { name: "State", exact: true }).click();
  await setSwitchState(page, "Feature UI state", true);
  await category(page, "UI");
  await choose(page, localState, "Components + presentation hooks");
  await showPolicyEffect(page, "UI", "ui-hooks", "Presentation hooks placement", localStateEffect);
  {
    await page.getByRole("textbox", { name: "Search structure" }).fill(`${ui}/hooks`);
    await expect(row(page, `${ui}/hooks/ui-state`)).toHaveAttribute("data-policy-permission", "out-of-scope");
    await expect(row(page, `${ui}/hooks/ui-state/use-ui-state.ts`)).toHaveAttribute("data-policy-permission", "out-of-scope");
    await expect(row(page, ui)).toHaveAttribute("data-policy-permission", "mixed");
    await expect(row(page, ui)).toContainText("Mixed");
  }
  await row(page, ui).getByRole("button", { name: `Inspect ${ui}`, exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  const explanation = await openRuleExplanation(inspector, "STATE-011");
  await expect(explanation).toContainText("Descendant summary — this is not a local control for every file.");
  await expect(explanation).toContainText("narrower responsibilities with different constraints");
  const mixedBadge = row(page, ui).locator(`[data-policy-status][tabindex="0"]`).filter({ hasText: "Mixed" }).first();
  await mixedBadge.hover();
  const mixedTooltip = page.locator(`[data-testid='projection-status-tooltip']`);
  await expect(mixedTooltip).toContainText(localStateEffect);
  await expect(mixedTooltip).toContainText("This folder summarizes different permissions in its child responsibilities.");
  await expect(mixedTooltip).toContainText("Conditional: components");
  await expect(mixedTooltip).toContainText("Out of scope: components/view-model.ts, hooks/ui-state, providers/ui-state");
  await expect(mixedTooltip).toContainText("narrower responsibilities with different constraints");
  await page.screenshot({ path: testInfo.outputPath("mixed-parent-and-binding.png"), animations: "disabled" });
});

test("links BOUNDARY-033 to the actual model choice and preserves optional hidden targets across seed and contract views", async ({ page }, testInfo) => {
  await page.goto("/structure.html");
  await category(page, "UI");
  await choose(page, "Presentation model placement", "Model directory");
  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  const decision = page.locator(`[data-decision-id="ui-model"]`);
  await decision.getByRole("button", { name: "Policy effects for Presentation model placement", exact: true }).click();
  let effects = page.getByRole("region", { name: "Policy effects for Presentation model placement", exact: true });
  await effects.getByRole("button", { name: "Show Presentation model structure in structure", exact: true }).click();
  await page.getByRole("complementary", { name: "Configuration" }).getByRole("button", { name: "Close policy effects", exact: true }).click();
  await inspect(page, `${ui}/model`);
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const inspectionHeading = page.getByTestId("inspection-heading");
  await expect(inspectionHeading).toContainText(/^Inspecting:/);
  await expect(inspectionHeading).toHaveCSS("justify-content", "center");
  await expect(inspector).toContainText("Optional location");
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  const explanation = await openRuleExplanation(inspector, "BOUNDARY-033");
  await expect(explanation).toContainText("Presentation model runtime boundary");
  await expect(explanation.getByRole("button", { name: "Configure Presentation hooks placement", exact: true })).toHaveCount(0);
  await expect(explanation.getByRole("button", { name: `Configure ${localState}`, exact: true })).toHaveCount(0);
  const configure = explanation.getByRole("button", { name: "Configure Presentation model placement", exact: true });
  await configure.focus();
  await page.keyboard.press("Enter");
  await expect(decision.getByRole("combobox", { name: "Presentation model placement", exact: true })).toBeFocused();
  await decision.getByRole("button", { name: "Policy effects for Presentation model placement", exact: true }).click();
  effects = page.getByRole("region", { name: "Policy effects for Presentation model placement", exact: true });
  await effects.getByRole("button", { name: "Show Presentation model structure in structure", exact: true }).click();
  await page.getByRole("complementary", { name: "Configuration" }).getByRole("button", { name: "Close policy effects", exact: true }).click();
  await expect(row(page, `${ui}/model`)).toHaveAttribute("data-policy-presence", "optional");
  await inspect(page, `${ui}/model`);
  await inspector.getByRole("tab", { name: "Overview", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("optional-model.png"), animations: "disabled" });

  await selectRepositorySeedSettings(page);
  await page.getByLabel("Seed target application", { exact: true }).selectOption("client");
  await page.getByLabel("Seed target feature", { exact: true }).selectOption("orders");
  await page.getByRole("checkbox", { name: "Include neutral starter files", exact: true }).uncheck();
  await page.getByRole("button", { name: "Seed output", exact: true }).click();
  await expect(page.getByRole("button", { name: `Inspect ${ui}/model/view-model.ts`, exact: true })).toHaveCount(0);
  await expect(projection(page)).toContainText(`${ui}/model`);
  await expect(projection(page).getByText(/^Contract locations outside this tree/)).toBeVisible();
  await page.getByRole("button", { name: "Architecture contract", exact: true }).click();
  await expect(projection(page)).toContainText("Presentation model structure");
  await expect(row(page, `${ui}/model`)).toHaveAttribute("data-policy-presence", "optional");
  await page.getByRole("button", { name: "Seed output", exact: true }).click();
  await expect(page.getByRole("button", { name: `Inspect ${ui}/model/view-model.ts`, exact: true })).toHaveCount(0);
});

test("replaces import arrows with a policy projection and replaces the policy when imports are selected", async ({ page }) => {
  await page.goto("/structure.html");
  await page.getByRole("textbox", { name: "Search structure" }).fill(ui);
  await page.getByRole("button", { name: `Show allowed imports from ${ui}`, exact: true }).click();
  await expect(page.getByRole("region", { name: "Import direction highlights", exact: true })).toBeVisible();
  await showLocalState(page);
  await expect(page.getByRole("region", { name: "Import direction highlights", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Clear policy projection", exact: true }).click();
  await expect(projection(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Import direction highlights", exact: true })).toHaveCount(0);
  await showLocalState(page);
  await page.getByRole("button", { name: `Show allowed imports from ${ui}`, exact: true }).click();
  await expect(page.getByRole("region", { name: "Import direction highlights", exact: true })).toBeVisible();
  await expect(projection(page)).toHaveCount(0);
});

test("closes a removed projection owner with an explanation and keeps another feature's choices independent", async ({ page }) => {
  await page.goto("/structure.html");
  await page.getByRole("textbox", { name: "New feature name", exact: true }).fill("billing");
  await page.getByRole("button", { name: "Add feature", exact: true }).click();
  await category(page, "UI");
  await page.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("orders");
  await choose(page, localState, "Components + presentation hooks");
  await showLocalState(page);
  await category(page, "Project");
  await page.getByRole("button", { name: "orders", exact: true }).click();
  await page.getByRole("button", { name: "Remove feature orders", exact: true }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(projection(page)).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /projection/i })).toBeVisible();
  await category(page, "UI");
  await expect(page.getByRole("combobox", { name: localState, exact: true })).toContainText("Components only");
  await showLocalState(page);
  await expect(projection(page)).toContainText("billing");
  await expect(projection(page)).not.toContainText("orders");
});

test("clears the projection when switching feature and does not restore it on return", async ({ page }) => {
  await page.goto("/structure.html");
  await page.getByRole("textbox", { name: "New feature name", exact: true }).fill("billing");
  await page.getByRole("button", { name: "Add feature", exact: true }).click();
  await category(page, "UI");
  await page.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("orders");
  await showLocalState(page);
  await page.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("billing");
  await expect(projection(page)).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /projection/i })).toBeVisible();
  await page.getByRole("combobox", { name: "Active feature", exact: true }).selectOption("orders");
  await expect(projection(page)).toHaveCount(0);
});

test("compares the reconciled React runtime contract after its dependent choices change", async ({ page }) => {
  await page.goto("/structure.html");
  await page.getByRole("tab", { name: "State", exact: true }).click();
  await setSwitchState(page, "Feature UI state", true);
  await category(page, "State");
  await choose(page, "Shared UI state implementation", "Custom external store");
  await choose(page, "UI state binding", "Direct consumption");
  await choose(page, "UI state writes", "Direct API");
  await choose(page, "Shared UI state implementation", "React reducer + context");
  await expect(page.getByRole("combobox", { name: "UI state binding", exact: true })).toContainText("Separate hooks");
  await expect(page.getByRole("combobox", { name: "UI state writes", exact: true })).toContainText("Through actions");
  const contractChanges = page.getByRole("button", { name: "Contract changes", exact: true });
  await contractChanges.click();
  const history = page.getByRole("dialog", { name: "Contract changes", exact: true });
  const edits = history.getByRole("button", { name: /^Inspect edit \d+$/ });
  await expect(edits).toHaveCount(5);
  const edit = edits.first();
  const editRow = edit.locator(`xpath=ancestor::tr[1]`);
  await expect(editRow).toContainText("Shared UI state implementation");
  await expect(editRow).toContainText("orders");
  await expect(editRow).toContainText(/\d+ affected/i);
  await expect(editRow).toContainText("Custom external store");
  await expect(editRow).toContainText("React reducer + context");
  const editDetails = await expandLatestEdit(history);
  const nestedEffects = editDetails.getByRole("button", { name: /^Inspect .* change \d+$/ });
  const effectLabels = await nestedEffects.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") ?? button.textContent ?? ""));
  expect(effectLabels.some((label) => /binding/i.test(label))).toBe(true);
  expect(effectLabels.some((label) => /write|access/i.test(label))).toBe(true);
  expect(effectLabels.some((label) => /state engine responsibility/i.test(label))).toBe(true);
  const change = editDetails.getByRole("button", { name: /^Inspect State engine responsibility change \d+$/ }).first();
  await change.click();
  await expect(change).toHaveAttribute("aria-expanded", "true");
  const detailsId = await change.getAttribute("aria-controls");
  const changeDetails = editDetails.locator(`[id="${detailsId}"]`);
  await expect(changeDetails).toContainText("React reducer + context");
  await expect(changeDetails).toContainText("BOUNDARY-030");
  const conditions = changeDetails.locator(`details`).filter({ hasText: "Conditions by location" });
  await conditions.getByText("Conditions by location", { exact: true }).click();
  await expect(conditions).toContainText(`${ui}/hooks/ui-state`);
  await expect(conditions).toContainText("BeforeOutside this contract.");
  await expect(conditions).toContainText("AfterRecognized state APIs and runtime dependencies must match this responsibility's selected engine.");
  await expect(conditions).toContainText(`${ui}/providers/ui-state`);
  await page.keyboard.press("Escape");
  await expect(history).toHaveCount(0);
  await showPolicyEffect(page, "State", "ui-state-engine", "Shared UI state implementation", "State engine responsibility");
  await inspect(page, `${ui}/providers/ui-state`);
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.locator(`[data-testid='node-path']`)).toHaveText(`${ui}/providers/ui-state`);
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  const explanation = await openRuleExplanation(inspector, "BOUNDARY-030");
  await expect(explanation).toContainText("A state runtime may use only the permitted external React APIs.");
  await expect(explanation.getByRole("button", { name: "Control status for BOUNDARY-030: Not run", exact: true })).toBeVisible();
});

test("keeps unsupported rule explanations disabled and explains the limitation on hover", async ({ page }) => {
  await page.goto("/structure.html");
  await inspect(page, "client/src/features/orders");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  const checks = inspector.getByRole("tabpanel", { name: "Checks" });
  const unsupported = checks.getByRole("button", { name: "Why BOUNDARY-001 applies", exact: true });
  await expect(unsupported).toBeDisabled();
  await expect(unsupported).toHaveAttribute("data-accent-color", "gray");
  await unsupported.locator("xpath=ancestor::*[@data-testid='rule-inspection-trigger']").hover();
  await expect(page.getByRole("tooltip")).toContainText("Spatial explanation is unsupported. Open the rule reference for its inputs and recognition limits.");
});
