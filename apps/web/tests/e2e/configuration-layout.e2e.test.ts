/*
 * @scenario-id web-configuration-layout
 * @targets application:web
 * @scenario category headings keep their size and expand overflowing descriptions without moving the form
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect category headings keep their size and expand overflowing descriptions without moving the form
 */

import { expect, test } from "@playwright/test";

test("category headings keep their size and expand overflowing descriptions without moving the form", async ({ page }) => {
  await page.goto("/structure");
  const shell = page.getByTestId("configuration-shell");
  const project = shell.getByRole("tabpanel", { name: "Project", exact: true });
  const header = project.locator(":scope > header");
  const initial = (await header.boundingBox())!;
  const panelBounds = (await project.boundingBox())!;
  expect(initial.x).toBe(panelBounds.x);
  expect(initial.width).toBe(panelBounds.width);
  const background = await header.locator(":scope > div").evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(background).not.toBe("rgba(0, 0, 0, 0)");

  for (const name of ["Application", "UI", "Tests"]) {
    await shell.getByRole("tab", { name, exact: true }).click();
    const heading = shell.getByRole("tabpanel", { name, exact: true }).locator(":scope > header");
    const bounds = (await heading.boundingBox())!;
    expect(bounds.width).toBe(initial.width);
    expect(bounds.height > initial.height).toBe(await heading.getAttribute("data-has-instruction") === "true");
    expect(bounds.height).toBeGreaterThanOrEqual(initial.height);
  }
  await shell.getByRole("tab", { name: "UI", exact: true }).click();
  const uiPanel = shell.getByRole("tabpanel", { name: "UI", exact: true });
  const instruction = uiPanel.getByText("Capability switches apply at their declared scope. Feature choices apply to the selected feature.", { exact: true });
  await expect(instruction).toHaveCount(1);
  await expect(uiPanel.locator(":scope > header")).toContainText(await instruction.innerText());
  const description = uiPanel.locator("header p").first();
  expect(await instruction.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))).toBeLessThan(await description.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize)));
  expect((await instruction.boundingBox())!.y).toBeGreaterThan((await description.boundingBox())!.y);
  await shell.getByRole("tab", { name: "Project", exact: true }).click();
  const field = project.getByRole("textbox", { name: "Application identity", exact: true });
  const fieldY = (await field.boundingBox())!.y;
  // Exercise actual browser overflow, including a long unbroken word.
  await header.locator("p").evaluate((element) => { element.textContent = "Long description ".repeat(15) + "x".repeat(100); element.style.width = "80%"; });
  const expand = header.getByRole("button", { name: "Expand Project description" });
  await expect(expand).toBeVisible();
  expect(await header.locator("p").evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await expand.click();
  const collapse = header.getByRole("button", { name: "Collapse Project description" });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  expect(await header.locator("p").evaluate((element) => element.scrollHeight === element.clientHeight)).toBe(true);
  expect((await header.boundingBox())!.height).toBe(initial.height);
  expect((await field.boundingBox())!.y).toBe(fieldY);
  await collapse.press("Escape");
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  expect((await field.boundingBox())!.y).toBe(fieldY);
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

    const heightsByInstruction = new Map<string | null, number>();
    for (const name of ["Project", "Application", "Backend", "State", "UI", "Tests"]) {
      await shell.getByRole("tab", { name, exact: true }).click();
      const category = shell.getByRole("tabpanel", { name, exact: true });
      const categoryHeader = (await category.locator(":scope > header").boundingBox())!;
      const categoryBounds = (await category.boundingBox())!;
      const firstContent = name === "Project" ? category.getByRole("group", { name: "Application platform" })
        : name === "Tests" ? category.getByRole("region", { name: "Test scope", exact: true })
          : category.getByRole("group").first();
      const firstContentBounds = (await firstContent.boundingBox())!;
      expect(Math.abs(firstContentBounds.y - categoryHeader.y - categoryHeader.height - 16)).toBeLessThan(1);
      expect(Math.abs(firstContentBounds.x - categoryBounds.x - 16)).toBeLessThan(1);
      expect(categoryHeader.x).toBe(categoryBounds.x);
      expect(categoryHeader.width).toBe(categoryBounds.width);
      const variant = await category.locator(":scope > header").getAttribute("data-has-instruction");
      if (!heightsByInstruction.has(variant)) heightsByInstruction.set(variant, categoryHeader.height);
      expect(categoryHeader.height).toBe(heightsByInstruction.get(variant));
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
    await sidebar.getByRole("button", { name: "Policy effects for Presentation hooks placement", exact: true }).click();
    const panel = sidebar.getByTestId("configuration-policy-panel");
    const content = panel.getByRole("region", { name: "Policy effects for Presentation hooks placement", exact: true });
    const heading = panel.getByRole("heading", { name: "Policy effects", exact: true });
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
    expect(Math.abs(cardBounds.x - (await heading.boundingBox())!.x)).toBeLessThan(2);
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
