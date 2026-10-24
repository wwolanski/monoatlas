import { expect } from "@playwright/test";

import type { Page } from "@playwright/test";

export async function setSwitchState(page: Page, name: string, enabled: boolean): Promise<void> {
  const toggle = page.getByRole("switch", { name, exact: true });
  const expected = String(enabled);
  if (await toggle.getAttribute("aria-checked") !== expected) await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", expected);
}

export async function expandTreePath(page: Page, path: string): Promise<void> {
  const expand = page.getByRole("button", { name: `Expand ${path}`, exact: true });
  if (await expand.count()) await expand.click();
}

export async function collapseTreePath(page: Page, path: string): Promise<void> {
  const collapse = page.getByRole("button", { name: `Collapse ${path}`, exact: true });
  if (await collapse.count()) await collapse.click();
}
