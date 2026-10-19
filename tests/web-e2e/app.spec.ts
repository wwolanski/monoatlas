import { expect, test } from "@playwright/test";

import type { Locator, Page, TestInfo } from "@playwright/test";
import { lintMessageRegistry } from "../../src/registry/message-registry.js";

const STRUCTURE_URL = "/src/web/structure.html";
const RULES_URL = "/src/web/index.html";
const DESKTOP_PROJECTS = ["desktop", "desktop1440"];
const MOBILE_PROJECTS = ["mobile", "mobile390"];
const REGISTRY_RULE_COUNT = Object.values(lintMessageRegistry)
  .reduce((total, messages) => total + Object.keys(messages).length, 0);

async function capturePage(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await page.screenshot({
    path: testInfo.outputPath(`${name}.png`),
    fullPage: true,
  });
}

async function chooseRadixOption(page: Page, label: string, option: string): Promise<void> {
  const toggle = page.getByRole("switch", { name: label, exact: true });
  if (["On", "Off"].includes(option) && await toggle.count()) {
    if (await toggle.getAttribute("aria-checked") !== String(option === "On")) await toggle.click();
    return;
  }
  const trigger = page.getByRole("combobox", { name: label });
  await trigger.click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function expandPathIfNeeded(scope: Locator, path: string): Promise<void> {
  const expand = scope.getByRole("button", { name: `Expand ${path}`, exact: true });
  if (await expand.count()) await expand.click();
}

function inspectButton(scope: Locator, path: string): Locator {
  return scope.getByRole("button", { name: `Inspect ${path}`, exact: true });
}

test.describe("repository structure explorer", () => {
  test("groups decisions by module and resolves dependent cross-module flows", async ({ page }, testInfo) => {
    test.skip(!DESKTOP_PROJECTS.includes(testInfo.project.name));
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(STRUCTURE_URL);
    const configuration = page.getByRole("complementary", { name: "Configuration" });
    const backend = configuration.getByRole("group", { name: "Backend integration", exact: true });
    const cache = configuration.getByRole("group", { name: "Server cache", exact: true });
    await expect(backend.getByRole("combobox", { name: "API operations" })).toHaveCount(0);
    await expect(cache.getByRole("switch", { name: "Server cache", exact: true })).toBeDisabled();
    await expect(cache).toContainText("Enable Backend integration first.");
    await expect(backend.locator('svg[data-icon="network"]').first()).toHaveAttribute("data-color", "violet");

    await chooseRadixOption(page, "Backend integration", "On");
    await expect(backend.getByRole("combobox", { name: "API operations" })).toBeVisible();
    await expect(backend.getByRole("combobox", { name: "API contracts" })).toBeVisible();
    await expect(configuration.getByRole("group", { name: "Application", exact: true }).getByRole("combobox", { name: "API contracts" })).toHaveCount(0);
    await chooseRadixOption(page, "API operations", "Read / write");
    await chooseRadixOption(page, "API contracts", "DTO boundary");
    await expect(backend.getByRole("combobox", { name: "API contracts" }).locator('svg[data-icon="braces"]')).toHaveCount(1);

    await chooseRadixOption(page, "Server cache", "On");
    await chooseRadixOption(page, "Cache invalidation", "Application events");
    const impacts = cache.getByRole("list", { name: "Modules affected by Cache invalidation" });
    await expect(impacts.getByRole("listitem")).toHaveCount(2);
    await expect(impacts).toContainText("Application");
    await expect(impacts).toContainText("Composition");
    await expect(cache.locator('svg[data-icon="layers"]').first()).toHaveAttribute("data-color", "teal");

    const tree = page.getByRole("main", { name: "Repository explorer" });
    const invalidation = "src/features/orders/infrastructure/api/cache/invalidation";
    await page.getByRole("textbox", { name: "Search structure" }).fill(invalidation);
    await inspectButton(tree, invalidation).click();
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await expect(inspector.locator(".architecture-flow").filter({ hasText: "Composition" })).toContainText("Application");
    await expect(inspector.locator(".architecture-flow").filter({ hasText: "Composition" })).toContainText("Server cache");
    await expect(inspector.locator(".policy-check-kind").filter({ hasText: "imports" }).first()).toBeVisible();
    await expect(inspector.locator(".policy-check-kind").filter({ hasText: /review/i }).first()).toBeVisible();
    await capturePage(page, testInfo, "module-composition");

    await chooseRadixOption(page, "Backend integration", "Off");
    await expect(backend.getByRole("combobox", { name: "API contracts" })).toHaveCount(0);
    await expect(cache.getByRole("switch", { name: "Server cache", exact: true })).toBeDisabled();
    await expect(cache.getByRole("combobox", { name: "Cache invalidation" })).toHaveCount(0);
    await expect(inspector.locator(".architecture-flow")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("keeps configuration, tree, and inspector in their desktop regions", async ({
    page,
  }, testInfo) => {
    test.skip(!DESKTOP_PROJECTS.includes(testInfo.project.name));
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(STRUCTURE_URL);

    const configuration = page.getByRole("complementary", {
      name: "Configuration",
    });
    const explorer = page.getByRole("main", { name: "Repository explorer" });
    const inspector = page.getByRole("complementary", { name: "Inspector" });

    await expect(configuration).toBeVisible();
    await expect(explorer).toBeVisible();
    await expect(inspector).toBeVisible();
    await expect(configuration).toContainText("v2");
    await expect(inspector.getByText("ARCHITECTURE DECISIONS")).toBeVisible();
    await expect(inspector).toContainText("Use-case organization");
    await expect(inspector).toContainText("from the blueprint default");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(0);

    const [configurationBox, explorerBox, inspectorBox] = await Promise.all([
      configuration.boundingBox(),
      explorer.boundingBox(),
      inspector.boundingBox(),
    ]);
    if (!configurationBox || !explorerBox || !inspectorBox) throw new Error("Desktop panels must have visible bounds");
    expect(configurationBox.x).toBeLessThan(explorerBox.x);
    expect(explorerBox.x).toBeLessThan(inspectorBox.x);

    await expect(page.getByRole("link", { name: "Structure", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Rules", exact: true })).toBeVisible();
    await capturePage(page, testInfo, "structure-desktop");
    expect(pageErrors).toEqual([]);
  });

  test("updates the tree, supports search and expansion, and validates seed input", async ({
    page,
  }, testInfo) => {
    test.skip(!DESKTOP_PROJECTS.includes(testInfo.project.name));
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(STRUCTURE_URL);

    const featureName = page.getByRole("textbox", { name: "Feature name" });
    await featureName.fill("billing");
    await chooseRadixOption(page, "Backend integration", "On");
    await chooseRadixOption(page, "API operations", "Read / write");
    await chooseRadixOption(page, "API contracts", "DTO boundary");

    const tree = page.getByRole("main", { name: "Repository explorer" });
    await expect(inspectButton(tree, "src/app/routes")).toBeHidden();
    await tree.getByRole("button", { name: "Expand src/app", exact: true }).click();
    await expect(tree.getByRole("button", { name: "Collapse src/app" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(inspectButton(tree, "src/app/routes")).toBeVisible();
    await expandPathIfNeeded(tree, "src");
    await expandPathIfNeeded(tree, "src/features");
    await expect(inspectButton(tree, "src/features/billing")).toBeVisible();
    await expandPathIfNeeded(tree, "src/features/billing");
    await expandPathIfNeeded(tree, "src/features/billing/infrastructure");
    await expect(
      inspectButton(tree, "src/features/billing/infrastructure/api"),
    ).toBeVisible();
    await inspectButton(tree, "src/features/billing/infrastructure/api").click();
    await expect(page.getByRole("complementary", { name: "Inspector" })).toContainText(
      "src/features/billing/infrastructure/api",
    );

    const search = page.getByRole("textbox", { name: "Search structure" });
    await search.fill("src/features/billing/infrastructure/api/dto");
    await expect(
      inspectButton(tree, "src/features/billing/infrastructure/api/dto"),
    ).toBeVisible();
    await inspectButton(tree, "src/features/billing/infrastructure/api/dto").click();
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await expect(inspector).toContainText("decision: api-contracts");
    await search.clear();

    await page.getByRole("button", { name: "Preview seed" }).click();
    const seedDialog = page.getByRole("dialog", { name: "Start with this structure" });
    await expect(seedDialog).toBeVisible();
    await expect(seedDialog).toContainText("--feature billing");
    await expect(seedDialog).toContainText("--architecture-version 2");
    await expect(seedDialog).toContainText("--extension backend-integration=true");
    await expect(seedDialog).toContainText("--decision api-contracts=dto");
    await page.keyboard.press("Escape");
    await expect(seedDialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Preview seed" })).toBeFocused();

    await featureName.fill("../escape");
    await expect(featureName).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("button", { name: "Preview seed" })).toBeDisabled();
    await expect(page.getByRole("alert")).toContainText("Start with a letter");

    await featureName.fill("billing");
    await page.getByRole("button", { name: "Expand all" }).click();
    await expect(page.getByRole("button", { name: "Collapse all" })).toBeVisible();
    await page.getByRole("button", { name: "Collapse all" }).click();
    await capturePage(page, testInfo, "structure-desktop-interactions");
    expect(pageErrors).toEqual([]);
  });

  test("opens configuration and details in mobile dialogs without horizontal overflow", async ({
    page,
  }, testInfo) => {
    test.skip(!MOBILE_PROJECTS.includes(testInfo.project.name));
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(STRUCTURE_URL);

    await expect(page.getByRole("complementary", { name: "Configuration" })).toBeHidden();
    const configurationTrigger = page.getByRole("button", { name: "Configuration" });
    await configurationTrigger.click();
    const configurationDialog = page.getByRole("dialog", { name: "Configuration" });
    await expect(configurationDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(configurationDialog).toBeHidden();
    await expect(configurationTrigger).toBeFocused();

    const tree = page.getByRole("main", { name: "Repository explorer" });
    await tree.getByRole("button", { name: /Inspect / }).first().click();
    const detailsTrigger = page.getByRole("button", { name: "Details" });
    await detailsTrigger.click();
    const inspectorDialog = page.getByRole("dialog", { name: "Details" });
    await expect(inspectorDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(inspectorDialog).toBeHidden();
    await expect(detailsTrigger).toBeFocused();

    const dimensions = await page.evaluate(() => ({
      body: document.body.scrollWidth,
      viewport: document.documentElement.clientWidth,
    }));
    expect(dimensions.body).toBeLessThanOrEqual(dimensions.viewport);
    await capturePage(page, testInfo, "structure-mobile");
    expect(pageErrors).toEqual([]);
  });
});

test.describe("rule catalog", () => {
  test("shows the complete catalog and category lists with distinct category colors", async ({ page }, testInfo) => {
    test.skip(!DESKTOP_PROJECTS.includes(testInfo.project.name));
    await page.goto(RULES_URL);

    const catalog = page.getByRole("list", { name: "Rules catalog" });
    const cards = catalog.getByRole("listitem");
    const categories = page.getByRole("navigation", { name: "Filter rules by category" });
    const allCategories = categories.getByRole("button", { name: /All categories/ });
    const total = Number(await allCategories.locator(".registry-category-count").innerText());
    expect(total).toBe(REGISTRY_RULE_COUNT);
    expect(total).toBeGreaterThan(25);
    await expect(cards).toHaveCount(total);
    await expect(page.getByRole("button", { name: /^(Previous|Next)$/ })).toHaveCount(0);

    const colors = await catalog.locator(".registry-card-category").evaluateAll((badges) =>
      [...new Map(badges.map((badge) => [badge.textContent, getComputedStyle(badge).color])).values()],
    );
    expect(new Set(colors).size).toBe(await categories.getByRole("button").count() - 1);

    const categoryButtons = categories.getByRole("button");
    for (let index = 1; index < await categoryButtons.count(); index += 1) {
      const category = categoryButtons.nth(index);
      const count = Number(await category.locator(".registry-category-count").innerText());
      await category.click();
      await expect(cards).toHaveCount(count);
      await cards.first().getByRole("button").click();
      const color = await cards.first().locator(".registry-card-category").evaluate((badge) => getComputedStyle(badge).color);
      await expect(page.getByRole("complementary", { name: "Inspector" }).locator(".registry-card-category")).toHaveCSS("color", color);
    }

    await allCategories.click();
    await expect(cards).toHaveCount(total);
    await cards.last().getByRole("button").click();
    await expect(page.getByRole("complementary", { name: "Inspector" })).toContainText(
      await cards.last().locator(".registry-rule-code").innerText(),
    );
  });

  test("filters and selects rules, supports deep links, and keeps navigation separate", async ({
    page,
  }, testInfo) => {
    test.skip(!DESKTOP_PROJECTS.includes(testInfo.project.name));
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(RULES_URL);

    const catalog = page.getByRole("main", { name: "Rule catalog" });
    const filters = page.getByRole("complementary", { name: "Filters" });
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await expect(catalog).toBeVisible();
    await expect(filters).toBeVisible();
    await expect(inspector).toBeVisible();

    const search = page.getByRole("searchbox", { name: /search rules/i });
    await search.fill("ARCH-007");
    await expect(catalog.getByText("ARCH-007", { exact: true }).first()).toBeVisible();

    const categories = filters.getByRole("navigation", {
      name: "Filter rules by category",
    });
    const categoryButton = categories.getByRole("button").nth(1);
    await categoryButton.click();
    await expect(categoryButton).toHaveAttribute("aria-pressed", "true");

    await filters.getByRole("button", { name: "Reset filters" }).click();
    await expect(search).toHaveValue("");
    await expect(categories.getByRole("button", { name: /All categories/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await catalog.getByRole("button", { name: /ARCH-007/ }).click();
    await expect(inspector).toContainText("ARCH-007");

    await page.goto(`${RULES_URL}?rule=ARCH-007`);
    await expect(page.getByRole("complementary", { name: "Inspector" })).toContainText(
      "ARCH-007",
    );
    await expect(page.getByRole("link", { name: "Rules" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Structure" })).toBeVisible();
    await capturePage(page, testInfo, "rules-desktop");
    expect(pageErrors).toEqual([]);
  });

  test("keeps the catalog usable on mobile without horizontal page overflow", async ({
    page,
  }, testInfo) => {
    test.skip(!MOBILE_PROJECTS.includes(testInfo.project.name));
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(RULES_URL);

    await expect(page.getByRole("complementary", { name: "Filters" })).toBeHidden();
    const filtersTrigger = page.getByRole("button", { name: "Filters" });
    await filtersTrigger.click();
    const filtersDialog = page.getByRole("dialog", { name: "Filters" });
    await expect(filtersDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(filtersDialog).toBeHidden();
    await expect(filtersTrigger).toBeFocused();

    const dimensions = await page.evaluate(() => ({
      body: document.body.scrollWidth,
      viewport: document.documentElement.clientWidth,
    }));
    expect(dimensions.body).toBeLessThanOrEqual(dimensions.viewport);
    await capturePage(page, testInfo, "rules-mobile");
    expect(pageErrors).toEqual([]);
  });
});
