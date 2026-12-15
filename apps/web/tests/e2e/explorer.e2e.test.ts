/*
 * @scenario-id explorer-rule-journey
 * @targets application:web
 * @scenario Discover rules and see the impact of a configuration change.
 * @flow Inspect a folder, follow a rule, compare dependent settings and undo edits.
 * @expect The tree, inspector and configuration agree throughout the preview.
 */

import { expect, test } from "./test-fixtures.ts";

test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test.beforeEach(async ({ page }) => {
  await page.goto("/structure");
});

test("inspect a rule by its color-coded ID and follow an import restriction", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "Domain", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /BOUNDARY-001.*Domain must not depend on Application/ }).click();
  await expect(page.getByText("Why it matters")).toBeVisible();
  await expect(page.getByRole("dialog").getByText("BOUNDARY-001", { exact: true })).toBeVisible();
  await page.locator("summary").filter({ hasText: "Technical details" }).click();
  await expect(page.getByText(/Default severity/)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: /Rules/ }).click();
  await page.getByRole("button", { name: "Why BOUNDARY-001 applies" }).click();
  await expect(page.getByTestId("rule-inspector-content")).toContainText("Domain is the innermost layer");
  await page.getByRole("button", { name: "All rules here" }).click();
  await page.getByRole("button", { name: "Imports", exact: true }).click();
  const row = page.locator("[data-file-row]").filter({ has: page.getByRole("button", { name: "Inspect client/src/features/orders/application", exact: true }) });
  await expect(row.locator('[data-policy-status="forbidden"]')).toBeVisible();
});

test("changing a prerequisite updates the tree and supports undo", async ({ page }) => {
  await page.getByRole("switch", { name: "Backend integration" }).click();
  await page.getByRole("switch", { name: "Server cache" }).click();
  await expect(page.getByRole("switch", { name: "Backend integration" })).toBeChecked();
  const cache = page.getByRole("button", { name: "Inspect client/src/features/orders/infrastructure/api/cache", exact: true });
  await expect(cache).toBeVisible();
  await cache.click();
  const inspector = page.getByLabel("Inspector", { exact: true });
  await expect(inspector.getByText("Why it’s here")).toBeVisible();
  await inspector.getByRole("button", { name: /Server cache.*Extension enabled/ }).click();
  await expect(page.getByRole("heading", { name: "Server cache settings" })).toBeVisible();
  await page.getByRole("button", { name: /Review changes/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Backend integration");
  await page.getByRole("dialog").locator("summary").filter({ hasText: "Rule impact" }).click();
  await expect(page.getByRole("dialog").getByText(/No checks have run/)).toBeVisible();
  await page.getByRole("button", { name: "Undo last edit" }).click();
  await expect(cache).toHaveCount(0);
  await expect(page.getByRole("switch", { name: "Backend integration" })).not.toBeChecked();
  await expect(page.getByRole("heading", { name: "Infrastructure", exact: true })).toBeVisible();
});

test("preview a decision, apply it, reset, then search the full library", async ({ page }) => {
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog").getByRole("textbox")).toBeFocused();
  await page.keyboard.type("Presentation mapper");
  await page.getByRole("button", { name: "Presentation mapper placement" }).click();
  await page.getByRole("button", { name: /Mapper directory/ }).click();
  await page.getByRole("button", { name: "Apply decision" }).click();
  const mapper = page.getByRole("button", { name: "Inspect client/src/features/orders/ui/model/mappers", exact: true });
  await expect(mapper).toBeVisible();
  await page.getByRole("button", { name: "Reset configuration" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Reset configuration" }).click();
  await expect(mapper).toHaveCount(0);
  await page.getByRole("link", { name: "Rule library" }).click();
  await page.getByRole("textbox", { name: "Search by topic or rule ID" }).fill("BOUNDARY-001");
  await page.getByRole("button", { name: /Domain must not depend on Application/ }).click();
  await page.getByRole("button", { name: /Locations in this project/ }).click();
  await page.getByRole("button", { name: "client/src/features/orders/domain", exact: true }).click();
  await expect(page.getByLabel("Inspector", { exact: true })).toContainText("client/src/features/orders/domain");
});

test("fits the minimum desktop viewport and gives guidance on small screens", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(page.getByRole("tab", { name: "Relationships" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1366);
  await page.setViewportSize({ width: 1024, height: 768 });
  const gear = page.getByRole("button", { name: "Configure Server cache" });
  await gear.click();
  await expect(page.getByRole("complementary", { name: "Server cache settings" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Relationships" })).toBeVisible();
  await expect(gear).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1024);
  await page.keyboard.press("Escape");
  await expect(gear).toBeFocused();
  await page.getByRole("button", { name: "Guide", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Open MonoAtlas on desktop" })).toBeVisible();
  await expect(page.getByRole("navigation")).toBeHidden();
});

test("follows a relationship and resolves a conflicting UI choice", async ({ page }) => {
  await page.getByRole("tab", { name: "Relationships" }).click();
  await page.getByRole("button", { name: "application · forbidden" }).click();
  await page.getByRole("button", { name: /BOUNDARY-001.*Domain must not depend on Application/ }).click();
  await expect(page.getByText("How to follow it")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("UI state binding");
  await page.getByRole("button", { name: "UI state binding", exact: true }).click();
  await page.getByRole("button", { name: /Direct consumption/ }).click();
  await expect(page.getByRole("button", { name: "Apply decision" })).toBeDisabled();
  await page.getByRole("button", { name: /Shared UI state implementation/ }).click();
  await page.getByRole("button", { name: /Custom external store/ }).click();
  await page.getByRole("button", { name: "Apply decision" }).click();
  await expect(page.getByRole("button", { name: /Review changes/ }).getByRole("status")).toContainText("Custom external store");
  await page.getByRole("button", { name: "Back to previous settings" }).click();
  await expect(page.getByRole("button", { name: /Direct consumption/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Apply decision" }).click();
  await expect(page.getByRole("button", { name: /Direct consumption/ })).toContainText("Current");
});

test("keeps the settings pane and tree available behind a rule guide", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const settings = page.getByRole("complementary", { name: "Feature UI state settings" });
  await page.getByRole("button", { name: "Configure Feature UI state", exact: true }).click();
  await expect(settings.getByText("Enabled", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Show rules for client/src/features/orders/ui", exact: true }).click();
  await expect(page.getByRole("tab", { name: /Rules/ })).toHaveAttribute("aria-selected", "true");
  await settings.locator("summary").filter({ hasText: "If you disable it" }).click();
  await settings.locator("summary").filter({ hasText: "Rule impact" }).click();
  await settings.getByRole("button", { name: /^Read / }).first().click();
  await expect(page.getByRole("dialog").getByText("Why it matters")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings.getByText("Deactivated").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
});

test("navigates the icon tree and groups with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const domain = page.getByRole("button", { name: "Inspect client/src/features/orders/domain", exact: true });
  const model = page.getByRole("button", { name: "Inspect client/src/features/orders/domain/model.ts", exact: true });
  await expect(domain.locator("img")).toHaveJSProperty("complete", true);
  await domain.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(model).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(model).toBeVisible();
  await page.getByRole("link", { name: "Rule library" }).click();
  await page.getByRole("button", { name: /^React / }).click();
  await expect(page.getByRole("button", { name: /REACT-017/ })).toBeVisible();
});

test("uses a persistent rule inspector with CLI guidance, controls and diagnostic template", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByRole("link", { name: "Rule library" }).click();
  const inspector = page.getByRole("complementary", { name: "Rule inspector" });
  await expect(inspector.getByRole("heading", { name: "Reason" })).toBeVisible();
  await page.getByRole("textbox", { name: "Search by topic or rule ID" }).fill("BOUNDARY-001");
  await expect(inspector.getByText("BOUNDARY-001", { exact: true })).toBeVisible();
  await expect(inspector.getByText(/Domain is the innermost layer/)).toBeVisible();
  await expect(inspector.getByRole("heading", { name: "How to fix" })).toBeVisible();
  await expect(inspector.getByText(/Move the required abstraction/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await inspector.getByRole("tab", { name: "Configuration" }).click();
  await expect(inspector.getByText("rules.BOUNDARY-001")).toBeVisible();
  await inspector.getByRole("tab", { name: "Technical" }).click();
  await expect(inspector.getByText(/matlas inspect-rule BOUNDARY-001/)).toBeVisible();
  await expect(inspector.locator("pre")).toContainText("Fix: Move the required abstraction");
  await page.getByRole("textbox", { name: "Search by topic or rule ID" }).fill("REACT-017");
  await expect(inspector.getByText("REACT-017", { exact: true })).toBeVisible();
  await expect(inspector.getByRole("heading", { name: "Reason" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1366);
});

test("previews the cache prerequisite from Guide and returns focus to the setting", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 768 });
  const backend = page.getByRole("switch", { name: "Backend integration" });
  await backend.click();
  await page.getByRole("button", { name: "Guide", exact: true }).click();
  await page.getByRole("button", { name: "Explore server cache" }).click();
  const drawer = page.getByRole("complementary", { name: "Server cache settings" });
  await drawer.locator("summary").filter({ hasText: "If you enable it" }).click();
  await expect(drawer.getByText("Backend integration", { exact: true })).toBeVisible();
  await expect(backend).not.toBeChecked();
  const required = drawer.getByRole("button", { name: /Backend integration.*Required/ });
  await required.click();
  await page.keyboard.press("Escape");
  await expect(required).toBeFocused();
  await drawer.getByRole("button", { name: "Enable extension" }).click();
  await expect(backend).toBeChecked();
  await expect(drawer.getByRole("combobox", { name: "Cache invalidation" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Configure Server cache" })).toBeFocused();
});

test("jumps from a rule application to a decision and reveals filtered locations from the keyboard", async ({ page }) => {
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").getByRole("textbox").fill("PLACEMENT-001");
  await page.keyboard.press("Enter");
  const rule = page.getByRole("dialog").filter({ hasText: "How to follow it" }).last();
  await rule.locator("summary").filter({ hasText: "Rule applications" }).click();
  await rule.locator("summary").filter({ hasText: "When this applies" }).click();
  await expect(rule).toContainText(/hook declaration/);
  await rule.getByRole("button", { name: /Required by Presentation hooks placement/ }).click();
  await expect(page.getByRole("complementary", { name: "Presentation hooks placement" })).toContainText("Set by this architecture");
  await page.getByRole("button", { name: "Hide inspector" }).click();
  await page.getByRole("button", { name: "Architecture contract" }).click();
  await page.getByRole("button", { name: "Collapse all" }).click();
  const filter = page.getByRole("searchbox", { name: "Search structure" });
  await filter.fill("unmatched-folder");
  await page.keyboard.press("Control+k");
  const query = page.getByRole("dialog").getByRole("textbox");
  await query.fill("orders/domain/model.ts");
  await query.press("ArrowDown");
  await expect(page.getByRole("button", { name: "client/src/features/orders/domain/model.ts" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(filter).toHaveValue("");
  await expect(page.getByRole("button", { name: "Seed output" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Inspect client/src/features/orders/domain/model.ts" })).toBeVisible();
  await expect(page.getByLabel("Inspector", { exact: true })).toContainText("orders/domain/model.ts");
});

test.describe("stable panels", () => {
  test.use({ reducedMotion: "reduce" });

  test("keeps a rule in place while expanding its locations", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 940 });
    await page.getByRole("button", { name: /^Read BOUNDARY-001/ }).first().click();
    const summary = page.getByRole("dialog").locator("summary").filter({ hasText: "Locations in this project" });
    const before = await summary.boundingBox();
    await summary.click();
    expect(await summary.boundingBox()).toEqual(before);
  });

  test("keeps the inspector tabs and extension controls aligned across short and scrolling views", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    const relationships = page.getByRole("tab", { name: "Relationships" });
    const original = await relationships.boundingBox();
    const content = page.locator("[data-inspector-content]");
    const scrolled = await content.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return element.scrollTop;
    });
    expect(scrolled).toBeGreaterThan(0);
    expect(await relationships.boundingBox()).toEqual(original);
    await relationships.click();
    expect(await content.evaluate((element) => element.scrollTop)).toBe(0);
    expect(await relationships.boundingBox()).toEqual(original);
    await relationships.press("ArrowLeft");
    await expect(page.getByRole("tab", { name: /Rules/ })).toBeFocused();
    expect(await relationships.boundingBox()).toEqual(original);
    await page.getByRole("button", { name: "Configure Global styles" }).click();
    const settings = page.getByRole("complementary", { name: "Global styles settings" });
    const disclosure = settings.locator("summary").filter({ hasText: "If you disable it" });
    const before = await disclosure.boundingBox();
    await disclosure.click();
    await expect(settings.locator("[data-settings-scroll]")).toHaveCSS("scrollbar-gutter", "stable");
    expect(await disclosure.boundingBox()).toEqual(before);
    await page.getByRole("button", { name: "Configure Feature UI state" }).click();
    const state = page.getByRole("complementary", { name: "Feature UI state settings" });
    const guidance = state.getByRole("switch", { name: "Show decision guidance" });
    const cards = state.locator("[data-decision-id]");
    expect(await cards.count()).toBeGreaterThan(2);
    const index = state.getByRole("combobox", { name: "Jump to decision" });
    await index.selectOption({ index: await cards.count() });
    await expect(cards.last().getByRole("combobox")).toBeFocused();
    await expect(index).toBeInViewport();
    await index.selectOption({ index: 1 });
    await expect(cards.first().getByRole("combobox")).toBeFocused();
    const height = await cards.first().evaluate((element) => element.clientHeight);
    await guidance.click();
    expect(await cards.first().evaluate((element) => element.clientHeight)).toBeLessThan(height);
    await expect(cards.first().getByRole("combobox")).toBeVisible();
    await cards.first().getByRole("button", { name: /Policy effects/ }).click();
    await page.getByRole("button", { name: "Back to previous settings" }).click();
    await expect(guidance).not.toBeChecked();
    await expect(cards.first().getByRole("button", { name: /Policy effects/ })).toBeFocused();
  });
});

test("keeps the navigation and sidebar aligned across workspace pages and history", async ({ page }) => {
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  const sidebar = page.getByRole("complementary", { name: /^(Configuration|Rule groups|Commands)$/ });
  await expect(sidebar).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const original = await navigation.elementHandle();
  const links = await navigation.boundingBox();
  const width = await sidebar.evaluate((element) => element.getBoundingClientRect().width);
  const checkLayout = async (label: string) => {
    await expect(sidebar).toHaveAccessibleName(label);
    await expect(sidebar.locator("header").first()).toHaveCSS("background-color", "rgb(255, 255, 255)");
    expect(await sidebar.evaluate((element) => element.getBoundingClientRect().width)).toBe(width);
    expect(await original.evaluate((element) => element.isConnected)).toBe(true);
    expect(await navigation.boundingBox()).toEqual(links);
  };
  await navigation.getByRole("link", { name: "Rule library" }).click();
  await checkLayout("Rule groups");
  await navigation.getByRole("link", { name: "Operations" }).click();
  await checkLayout("Commands");
  await page.goBack();
  await checkLayout("Rule groups");
  await page.goBack();
  await checkLayout("Configuration");
  await page.goForward();
  await checkLayout("Rule groups");
});

test("keeps a large project tree bounded while scrolling, searching and navigating by keyboard", async ({ page }) => {
  // Extend the development server's project projection only in this browser.
  await page.route("**/seed-design/application/use-cases/repository-explorer-project.ts", async (route) => {
    const original = JSON.stringify(route.request().url() + "?original");
    await route.fulfill({ contentType: "text/javascript", body: `
      import { repositoryExplorerProject as project } from ${original};
      const entries = [];
      for (let folder = 0; folder < 1000; folder++) {
        const path = "client/mock-" + folder;
        entries.push({ path, kind: "directory", technical: true, description: "Test folder" });
        for (let file = 0; file < 20; file++) {
          entries.push({ path: path + "/item-" + file + ".ts", kind: "file", technical: true, description: "Test file" });
        }
      }
      export function repositoryExplorerProject(...args) {
        const view = project(...args);
        return { ...view, project: { ...view.project, entries: [...view.project.entries, ...entries] } };
      }
    ` });
  });
  await page.reload();
  const tree = page.getByTestId("file-tree");
  const viewport = page.getByTestId("workspace-content");
  await page.getByRole("button", { name: "Expand all" }).click();
  await expect.poll(() => tree.evaluate((list) => list.scrollHeight)).toBeGreaterThan(700_000);
  const rows = tree.getByTestId("file-tree-item");
  expect(await rows.count()).toBeLessThan(80);
  await viewport.evaluate((area) => { area.scrollTop = area.scrollHeight / 2; });
  const middle = tree.locator('[data-tree-path*="mock-"]').first();
  await expect(middle).toBeAttached();
  const current = tree.locator('[data-tree-path*="mock-"]').nth(15);
  await current.focus();
  await page.keyboard.press("End");
  await expect(rows.last().getByTestId("file-select")).toBeFocused();
  await expect(rows.last()).toBeInViewport();
  await page.keyboard.press("Home");
  await expect(rows.first().getByTestId("file-select")).toBeFocused();
  await expect(rows.first()).toBeInViewport();
  const search = page.getByRole("searchbox", { name: "Search structure" });
  await search.fill("mock-999/item-19.ts");
  const file = tree.getByRole("button", { name: "Inspect client/mock-999/item-19.ts", exact: true });
  await file.click();
  await expect(file).toHaveAttribute("aria-pressed", "true");
  await search.clear();
  await expect.poll(() => tree.evaluate((list) => list.scrollHeight)).toBeGreaterThan(700_000);
  await expect(file).toHaveAttribute("aria-pressed", "true");
  await expect(file).toBeInViewport();
  await page.getByRole("button", { name: "Collapse all" }).click();
  await expect(file).toHaveCount(0);
});
