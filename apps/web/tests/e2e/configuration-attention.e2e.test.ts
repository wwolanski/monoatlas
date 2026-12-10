/*
 * @scenario-id web-configuration-attention
 * @targets application:web
 * @scenario highlights the exact select after rule navigation, replays on repeat navigation and clears on interaction
 * @flow Desktop browser interaction → rendered RepoAtlas workspace → observed result.
 * @expect highlights the exact select after rule navigation, replays on repeat navigation and clears on interaction
 */

import { expect, test } from "@playwright/test";
import { setSwitchState } from "./helpers.js";

import type { Page } from "@playwright/test";

async function inspectStateEngine(page: Page) {
  await page.goto("/structure");
  const configuration = page.getByRole("complementary", { name: "Configuration" });
  await configuration.getByRole("tab", { name: "State", exact: true }).click();
  await setSwitchState(page, "Feature UI state", true);
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  const path = "client/src/features/orders/ui/providers/ui-state";
  await page.getByRole("textbox", { name: "Search structure" }).fill(path);
  await page.getByRole("button", { name: `Inspect ${path}`, exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await inspector.getByRole("tab", { name: /^Checks/ }).click();
  await inspector.getByRole("button", { name: "Why STATE-002 applies", exact: true }).click();
  const configure = inspector.getByRole("button", { name: "Configure Shared UI state implementation", exact: true });
  const settings = configuration.getByRole("complementary", { name: "Feature UI state settings", exact: true });
  const control = settings.getByRole("combobox", { name: "Shared UI state implementation", exact: true });
  return { configure, configuration, settings, control };
}

test("highlights the exact select after rule navigation, replays on repeat navigation and clears on interaction", async ({ page }, testInfo) => {
  await page.clock.install();
  const { configure, configuration, settings, control } = await inspectStateEngine(page);
  await configure.click();
  await expect(settings).toBeVisible();
  await expect(configuration.getByRole("tab", { name: "State", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(control).toBeFocused();
  const beam = control.getByTestId("border-beam");
  await expect(beam).toBeVisible();
  await expect(beam).toHaveAttribute("aria-hidden", "true");
  await expect(beam).toHaveCSS("pointer-events", "none");
  await expect(settings.getByTestId("border-beam")).toHaveCount(1);
  expect(await beam.evaluate((element) => getComputedStyle(element, "::before").animationName)).toContain("border-beam-spin");
  expect(await beam.evaluate((element) => Math.abs(element.getBoundingClientRect().width - (element.parentElement?.getBoundingClientRect().width ?? 0)))).toBeLessThanOrEqual(2);
  await page.screenshot({ path: testInfo.outputPath("state-engine-border-beam.png") });

  const firstBeam = await beam.elementHandle();
  const firstControl = await control.elementHandle();
  await configure.focus();
  await page.keyboard.press("Enter");
  await expect(control).toBeFocused();
  await expect(beam).toBeVisible();
  await expect.poll(() => firstBeam?.evaluate((element) => element.isConnected)).toBe(false);
  expect(await control.evaluate((element, previous) => element === previous, firstControl)).toBe(true);

  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radiogroup", { name: "Shared UI state implementation", exact: true })).toBeVisible();
  await expect(beam).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(control).toBeFocused();

  await configure.click();
  await expect(beam).toBeVisible();
  await page.clock.fastForward(60000);
  await expect(beam).toBeVisible();
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  await configuration.getByRole("tab", { name: "State", exact: true }).click();
  await configuration.getByRole("button", { name: "Configure Feature UI state", exact: true }).click();
  await expect(beam).toBeVisible();
  await control.click();
  await expect(page.getByRole("radiogroup", { name: "Shared UI state implementation", exact: true })).toBeVisible();
  await expect(beam).toHaveCount(0);
  await page.keyboard.press("Escape");
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  await configuration.getByRole("tab", { name: "State", exact: true }).click();
  await configuration.getByRole("button", { name: "Configure Feature UI state", exact: true }).click();
  await expect(beam).toHaveCount(0);
});

test("uses a static border when reduced motion is requested", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { configure, control } = await inspectStateEngine(page);
  await configure.click();
  const beam = control.getByTestId("border-beam");
  await expect(beam).toBeVisible();
  expect(await beam.evaluate((element) => getComputedStyle(element, "::before").animationName)).toBe("none");
  await control.click();
  await expect(page.getByRole("radiogroup", { name: "Shared UI state implementation", exact: true })).toBeVisible();
  await expect(beam).toHaveCount(0);
});
