import { expect, test, type Page } from "@playwright/test";

async function openPreview(page: Page, decisionId: string) {
  const decision = page.locator(`[data-decision-id="${decisionId}"]`);
  await decision.getByRole("button", { name: /^Policy effects for / }).click();
  const policy = page.getByRole("region", { name: /^Policy effects for / });
  await policy.getByRole("tab", { name: "Preview change", exact: true }).click();
  return policy.getByRole("region", { name: "Decision change preview", exact: true });
}

test("previews actions to direct by disabling only the raw-write requirement", async ({ page }) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "State", exact: true }).click();
  const engine = configuration.getByRole("combobox", { name: "Shared UI state implementation", exact: true });
  if (!(await engine.textContent())?.includes("Zustand")) {
    await engine.click();
    await page.getByRole("radiogroup", { name: "Shared UI state implementation", exact: true }).getByRole("radio", { name: /Zustand/ }).click();
  }
  const preview = await openPreview(page, "ui-state-access");
  await preview.getByRole("combobox", { name: "Proposed choice", exact: true }).selectOption("direct");
  await expect(preview.getByRole("status")).toContainText("requirements changed");
  const disable = preview.getByRole("region", { name: "Disable requirements", exact: true });
  await expect(disable.getByText("STATE-009", { exact: true })).toBeVisible();
  for (const unaffected of ["STATE-006", "STATE-007", "STATE-008", "STATE-010"]) {
    await expect(disable.getByText(unaffected, { exact: true })).toHaveCount(0);
  }
  await expect(preview).toContainText("configuration not written · checks not run · no pass result");
});

test("previews components-only by enabling only the presentation-hook local-state requirement", async ({ page }) => {
  await page.goto("/structure.html");
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "UI", exact: true }).click();
  const decision = configuration.locator('[data-decision-id="ui-local-state"]');
  const control = decision.getByRole("combobox", { name: "React local state policy", exact: true });
  if (!(await control.textContent())?.includes("Components + presentation hooks")) {
    await control.click();
    await page.getByRole("radiogroup", { name: "React local state policy", exact: true }).getByRole("radio", { name: "Components + presentation hooks", exact: true }).click();
  }
  const preview = await openPreview(page, "ui-local-state");
  await preview.getByRole("combobox", { name: "Proposed choice", exact: true }).selectOption("components");
  await expect(preview.getByRole("status")).toContainText("requirements changed");
  const enable = preview.getByRole("region", { name: "Enable requirements", exact: true });
  await expect(enable.getByText("STATE-012", { exact: true })).toBeVisible();
  await expect(enable.getByText("STATE-011", { exact: true })).toHaveCount(0);
  await expect(preview.getByRole("region", { name: "Disable requirements", exact: true })).toContainText("0 applications");
});
