/*
 * @scenario-id operations-command-form-parity
 * @targets application:web
 * @scenario command forms stay in sync with the visible RepoAtlas command preview
 * @flow Operations form → changed options and subcommands → rendered command preview or saved example.
 * @expect test subcommands and request templates remain available as guided form choices
 */

import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("keeps command option forms and preview in parity", async ({ page }) => {
  await page.goto("/operations.html?command=context&arg.path=src/app.ts");

  const main = page.getByRole("main", { name: "Repository operations" });
  await expect(main).toBeVisible();
  const commandForm = main.getByRole("combobox", { name: "Command form", exact: true });
  await expect(commandForm).toHaveValue("path");
  await expect(main.getByText("npm exec --no -- repoatlas context src/app.ts", { exact: true })).toBeVisible();

  await commandForm.selectOption("symbol");
  await main.getByLabel("--symbol", { exact: false }).fill("OrderStore");
  await expect(main.getByText("npm exec --no -- repoatlas context --symbol OrderStore", { exact: true })).toBeVisible();

  await page.getByRole("navigation", { name: "Operation categories" }).getByRole("button", { name: "Select tests operation", exact: true }).click();
  const topic = main.getByRole("combobox", { name: "Testing operation", exact: true });
  const topicIds = await topic.locator("option").evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  expect(topicIds).toEqual(expect.arrayContaining(["inspect", "discover", "run", "verify", "import"]));
  await topic.selectOption("discover");
  await expect(main.getByText("npm exec --no -- repoatlas tests discover", { exact: true })).toBeVisible();

  await page.getByRole("navigation", { name: "Operation categories" }).getByRole("button", { name: "Select plan operation", exact: true }).click();
  const requestType = page.getByRole("combobox", { name: "Change request type", exact: true });
  const requestOptions = await requestType.locator("option").evaluateAll((options) => options.map((option) => option.textContent ?? ""));
  expect(requestOptions.length).toBeGreaterThan(5);
  expect(requestOptions.join(" ")).toContain("Add a feature");

  const exampleDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download JSON example", exact: true }).click();
  const example = await exampleDownload;
  expect(example.suggestedFilename()).toMatch(/-request\.json$/u);
  const exampleText = await readFile(await example.path(), "utf8");
  expect(JSON.parse(exampleText)).toEqual(expect.any(Object));
});


test("opens field guidance using the keyboard and restores focus after dismissal", async ({ page }) => {
  await page.goto("/operations.html");
  const help = page.getByRole("button", { name: "About --owner" });
  await help.focus();
  await page.keyboard.press("Enter");
  const description = page.getByRole("dialog", { name: "About --owner" });
  await expect(description).toContainText("--affected");
  await page.keyboard.press("Escape");
  await expect(description).toBeHidden();
  await expect(help).toBeFocused();
});
