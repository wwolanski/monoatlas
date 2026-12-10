/*
 * @scenario-id web-configuration-layout
 * @targets application:web
 * @scenario presents a compact category rail, focused editors and contextual education
 * @flow Desktop and narrow browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect category icons expose labels and settings and education can be opened and dismissed with focus restoration
 */

import { expect, test } from "@playwright/test";

test("keeps the compact icon rail and opens contextual education from the keyboard", async ({ page }) => {
  await page.goto("/structure");
  const shell = page.getByTestId("configuration-shell");
  const categories = shell.getByRole("tablist", { name: "Configuration categories" });
  await expect(categories).toHaveAttribute("aria-orientation", "vertical");
  expect((await categories.boundingBox())!.width).toBeLessThanOrEqual(50);
  for (const name of ["Project", "Application", "Backend", "State", "UI", "Tests"]) {
    await expect(categories.getByRole("tab", { name, exact: true })).toBeVisible();
  }
  const state = categories.getByRole("tab", { name: "State", exact: true });
  await state.hover();
  await expect(page.getByRole("tooltip")).toHaveText("State");
  await state.click();
  const panel = shell.getByRole("tabpanel", { name: "State", exact: true });
  const global = panel.getByRole("region", { name: "Global state", exact: true });
  await expect(global).toContainText("Application · Off");
  await expect(global).toHaveAttribute("data-muted", "true");
  const guide = global.getByRole("button", { name: "About Global state", exact: true });
  await guide.hover();
  await expect(page.getByRole("tooltip")).toContainText("Client state owned by the whole application");
  await guide.focus();
  await guide.press("Enter");
  const lesson = page.getByRole("dialog", { name: "Global state", exact: true });
  await expect(lesson).toContainText("across all its features");
  await page.keyboard.press("Escape");
  await expect(lesson).toBeHidden();
  await expect(guide).toBeFocused();
  const globalSwitch = global.getByRole("switch", { name: "Global state", exact: true });
  await expect(globalSwitch).not.toBeChecked();
  await globalSwitch.check();
  await expect(global).not.toHaveAttribute("data-muted", "true");
});

test("returns from the nested education modal and settings on a narrow screen", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 430, height: 900 });
  await page.goto("/structure");
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
  const configuration = page.getByRole("dialog", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  const configure = configuration.getByRole("button", { name: "Configure React UI", exact: true });
  await configure.click();
  const settings = configuration.getByRole("complementary", { name: "React UI settings", exact: true });
  await expect(settings).toBeFocused();
  await expect(configure).toBeHidden();
  const guide = settings.getByRole("button", { name: "About Presentation model placement", exact: true });
  await guide.click();
  const lesson = page.getByRole("dialog", { name: "Presentation model placement", exact: true });
  await expect(lesson).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("education-mobile.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(lesson).toBeHidden();
  await expect(guide).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("settings-mobile.png"), animations: "disabled" });
  await settings.focus();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await expect(configure).toBeFocused();
});

for (const width of [1280, 1440, 1920]) {
  test(`keeps configuration flush and policy content inset with independent scrolling at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/structure");
    const sidebar = page.getByRole("complementary", { name: "Configuration", exact: true });
    const shell = sidebar.getByTestId("configuration-shell");
    const scopeControl = sidebar.getByRole("region", { name: "Configuration scope", exact: true });
    const sidebarBounds = (await sidebar.boundingBox())!;
    const scopeBounds = (await scopeControl.boundingBox())!;
    const shellBounds = (await shell.boundingBox())!;
    const activeOwner = sidebar.getByLabel("Active owner", { exact: true });
    const initialOwner = await activeOwner.inputValue();
    expect(Math.abs(shellBounds.x - sidebarBounds.x)).toBeLessThan(1);
    expect(Math.abs(shellBounds.y - sidebarBounds.y)).toBeLessThan(1);
    expect(scopeBounds.height).toBeLessThanOrEqual(64);
    expect(Math.abs(shellBounds.y + shellBounds.height - sidebarBounds.y - sidebarBounds.height)).toBeLessThan(1);
    expect(Math.abs(shellBounds.width - sidebarBounds.width)).toBeLessThan(2);

    for (const name of ["Project", "Application", "Backend", "State", "UI", "Tests"]) {
      await shell.getByRole("tab", { name, exact: true }).click();
      const category = shell.getByRole("tabpanel", { name, exact: true });
      const categoryHeader = (await category.locator(":scope > header").boundingBox())!;
      const categoryBounds = (await category.boundingBox())!;
      const firstContent = name === "Project" ? category.getByRole("group", { name: "Application platform" })
        : name === "Tests" ? category.getByRole("region", { name: "Test scope", exact: true })
          : category.getByRole("region").first();
      const firstContentBounds = (await firstContent.boundingBox())!;
      expect(Math.abs(firstContentBounds.y - categoryHeader.y - categoryHeader.height - 16)).toBeLessThan(1);
      expect(Math.abs(firstContentBounds.x - categoryBounds.x - 16)).toBeLessThan(1);
      expect(categoryHeader.x).toBe(categoryBounds.x);
      expect(categoryHeader.width).toBe(categoryBounds.width);
      expect(await category.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      await shell.screenshot({ path: testInfo.outputPath(`configuration-${name.toLowerCase().replaceAll(" ", "-")}-${width}.png`), animations: "disabled" });
    }

    await activeOwner.selectOption({ label: "Repository settings" });
    await shell.getByRole("tab", { name: "Seed", exact: true }).click();
    const seedPanel = shell.getByRole("tabpanel", { name: "Seed", exact: true });
    const seedHeading = seedPanel.locator(":scope > header");
    const seedFirstContent = seedPanel.getByRole("heading", { name: "Repository seed", exact: true });
    const seedPanelBounds = (await seedPanel.boundingBox())!;
    const seedHeaderBounds = (await seedHeading.boundingBox())!;
    const seedContentBounds = (await seedFirstContent.boundingBox())!;
    expect(Math.abs(seedContentBounds.y - seedHeaderBounds.y - seedHeaderBounds.height - 16)).toBeLessThan(1);
    expect(Math.abs(seedContentBounds.x - seedPanelBounds.x - 16)).toBeLessThan(1);
    await shell.screenshot({ path: testInfo.outputPath(`configuration-seed-${width}.png`), animations: "disabled" });
    await activeOwner.selectOption(initialOwner);

    await sidebar.getByRole("tab", { name: "UI", exact: true }).click();
    await sidebar.getByRole("button", { name: "Configure React UI", exact: true }).click();
    await sidebar.getByRole("button", { name: "Policy effects for Presentation hooks placement", exact: true }).click();
    const panel = sidebar.getByRole("complementary", { name: "React UI settings", exact: true });
    const content = panel.getByRole("region", { name: "Policy effects for Presentation hooks placement", exact: true });
    const heading = panel.getByRole("heading", { name: "React UI settings", exact: true });
    await expect.poll(async () => {
      const panelBounds = (await panel.boundingBox())!;
      const openSidebarBounds = (await sidebar.boundingBox())!;
      return Math.abs(panelBounds.x + panelBounds.width - openSidebarBounds.x - openSidebarBounds.width);
    }).toBeLessThan(1);
    const panelBounds = (await panel.boundingBox())!;
    const openSidebarBounds = (await sidebar.boundingBox())!;
    expect(Math.abs(panelBounds.x - shellBounds.x - shellBounds.width)).toBeLessThan(1);
    expect(Math.abs(panelBounds.width - shellBounds.width)).toBeLessThan(1);
    expect(Math.abs(panelBounds.y - openSidebarBounds.y)).toBeLessThan(1);
    expect(Math.abs(panelBounds.height - openSidebarBounds.height)).toBeLessThan(1);
    expect(panelBounds.x + panelBounds.width).toBeLessThanOrEqual(openSidebarBounds.x + openSidebarBounds.width + 1);

    const cardBounds = (await content.getByRole("article").first().boundingBox())!;
    const leftInset = cardBounds.x - panelBounds.x;
    const rightInset = panelBounds.x + panelBounds.width - cardBounds.x - cardBounds.width;
    expect(leftInset).toBeGreaterThanOrEqual(16);
    expect(rightInset).toBeGreaterThanOrEqual(16);
    expect(Math.abs(leftInset - rightInset)).toBeLessThan(2);
    expect((await heading.boundingBox())!.x).toBeGreaterThanOrEqual(panelBounds.x + 16);
    expect(await content.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    const headingY = (await heading.boundingBox())!.y;
    const ui = shell.getByRole("tabpanel", { name: "UI", exact: true });
    const configurationScroll = await ui.evaluate((element) => element.scrollTop);
    await content.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    expect(await content.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect((await heading.boundingBox())!.y).toBe(headingY);
    expect(await ui.evaluate((element) => element.scrollTop)).toBe(configurationScroll);
    await expect(heading).toBeInViewport();

    await content.evaluate((element) => { element.scrollTop = 0; });
    await page.screenshot({ path: testInfo.outputPath(`configuration-policy-${width}.png`), animations: "disabled" });
    await content.getByRole("tab", { name: /^Linked checks/ }).click();
    const rule = content.getByRole("button", { name: /^Read PLACEMENT-001:/ });
    const codeBounds = (await rule.locator("code").boundingBox())!;
    const summaryBounds = (await rule.locator(":scope > span").last().boundingBox())!;
    expect(summaryBounds.y).toBeGreaterThanOrEqual(codeBounds.y + codeBounds.height);
    const ruleBounds = (await rule.boundingBox())!;
    expect(ruleBounds.x + ruleBounds.width).toBeLessThan(panelBounds.x + panelBounds.width - 16);
    await page.screenshot({ path: testInfo.outputPath(`configuration-checks-${width}.png`), animations: "disabled" });
    await sidebar.getByRole("button", { name: "Close policy effects", exact: true }).click();
    await sidebar.getByRole("button", { name: "Close React UI settings", exact: true }).click();
    await expect.poll(async () => Math.abs((await sidebar.boundingBox())!.width - sidebarBounds.width)).toBeLessThan(1);
  });
}

test("allocates a wider configuration column at 1920px", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto("/structure");
  const sidebar = page.getByRole("complementary", { name: "Configuration", exact: true });
  const shell = sidebar.getByTestId("configuration-shell");
  expect((await shell.boundingBox())!.width).toBeGreaterThan(360);
});

test("shows one keyboard focus ring on inspector tabs and clears it on a pointer click", async ({ page }) => {
  await page.goto("/structure");
  const tabs = page.getByRole("tablist", { name: "Location details" });
  const checks = tabs.getByRole("tab", { name: /Checks/ });
  const decisions = tabs.getByRole("tab", { name: "Decisions" });
  await checks.click();
  await expect(checks).toHaveAttribute("aria-selected", "true");
  await expect(checks).toHaveCSS("outline-style", "none");
  await expect(checks.locator(".rt-BaseTabListTriggerInner")).toHaveCSS("outline-style", "none");

  await checks.press("ArrowRight");
  await expect(decisions).toBeFocused();
  await expect(decisions).toHaveCSS("outline-style", "none");
  await expect(decisions.locator(".rt-BaseTabListTriggerInner")).toHaveCSS("outline-style", "solid");

  await checks.click();
  await expect(checks).toBeFocused();
  await expect(checks.locator(".rt-BaseTabListTriggerInner")).toHaveCSS("outline-style", "none");
});
