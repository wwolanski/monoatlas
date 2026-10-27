import { expect, test } from "@playwright/test";

for (const width of [1280, 1440, 1920]) {
  test(`keeps configuration flush and policy content inset with independent scrolling at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/structure.html");
    const sidebar = page.getByRole("complementary", { name: "Configuration", exact: true });
    const shell = sidebar.getByTestId("configuration-shell");
    const sidebarBounds = (await sidebar.boundingBox())!;
    const shellBounds = (await shell.boundingBox())!;
    expect(Math.abs(shellBounds.x - sidebarBounds.x)).toBeLessThan(1);
    expect(Math.abs(shellBounds.y - sidebarBounds.y)).toBeLessThan(1);
    expect(Math.abs(shellBounds.height - sidebarBounds.height)).toBeLessThan(1);
    expect(Math.abs(shellBounds.width - sidebarBounds.width)).toBeLessThan(2);
    if (width >= 1600) expect(shellBounds.width).toBeGreaterThan(360);

    await sidebar.getByRole("tab", { name: "UI", exact: true }).click();
    await sidebar.getByRole("button", { name: "Policy effects for Presentation hooks placement", exact: true }).click();
    const panel = sidebar.getByTestId("configuration-policy-panel");
    const content = panel.getByRole("region", { name: "Policy effects for Presentation hooks placement", exact: true });
    const heading = panel.getByRole("heading", { name: "Policy effects", exact: true });
    const panelBounds = (await panel.boundingBox())!;
    const openSidebarBounds = (await sidebar.boundingBox())!;
    expect(Math.abs(panelBounds.x - shellBounds.x - shellBounds.width)).toBeLessThan(1);
    expect(Math.abs(panelBounds.width - shellBounds.width)).toBeLessThan(1);
    expect(panelBounds.x + panelBounds.width).toBeLessThanOrEqual(openSidebarBounds.x + openSidebarBounds.width + 1);
    expect(Math.abs(panelBounds.height - openSidebarBounds.height)).toBeLessThan(1);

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
