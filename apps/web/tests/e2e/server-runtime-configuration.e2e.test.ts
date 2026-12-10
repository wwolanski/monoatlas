/*
 * @scenario-id web-server-runtime-configuration
 * @targets application:web
 * @scenario configures HTTP, scheduled jobs and workers in the selected backend's workspace
 * @flow Desktop browser interaction → repository design → exported server configuration.
 * @expect exposes focused editors and saves runtime settings for the selected server
 */

import { expect, test } from "@playwright/test";
import { createRepositoryDesign } from "@repoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { readRepositoryDesign, repositoryDesignExportLink } from "./helpers.js";

import type { RepositoryDesign, RepositoryModelConfig } from "@repoatlas/analyzer/architecture";
import type { Page } from "@playwright/test";

const backend = "services/api";

async function openServer(page: Page, narrow = false): Promise<void> {
  const config = repositoryModelConfig({
    unmanaged: [],
    servers: [
      { id: "api", workspaceId: "api", root: backend, units: ["inventory", "orders"] },
      { id: "admin-api", workspaceId: "admin-api", root: "services/admin", units: ["audit"] },
    ],
  }) as RepositoryModelConfig;
  await page.goto("/structure");
  if (narrow) await page.getByRole("button", { name: "Configuration", exact: true }).click();
  await page.getByLabel("Import repository design", { exact: true }).setInputFiles({
    name: "server-runtime.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(createRepositoryDesign(config))),
  });
  await page.getByRole("combobox", { name: "Active owner", exact: true }).selectOption(backend);
}

async function savedArchitecture(page: Page): Promise<RepositoryModelConfig["applications"][string]["architecture"]> {
  const href = await repositoryDesignExportLink(page).getAttribute("href");
  return readRepositoryDesign(decodeURIComponent(href!.split(",")[1])).config.applications.api.architecture;
}

async function savedDesign(page: Page): Promise<RepositoryDesign> {
  const href = await repositoryDesignExportLink(page).getAttribute("href");
  return readRepositoryDesign(decodeURIComponent(href!.split(",")[1])).document;
}

test("keeps the server overview compact and edits HTTP in its own settings panel", async ({ page }) => {
  await openServer(page);
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  const tabs = configuration.getByRole("tablist", { name: "Configuration categories" });
  await expect(configuration.getByRole("region", { name: "Modules", exact: true })).toBeVisible();
  await expect(configuration.getByRole("switch", { name: "HTTP (Fastify)" })).toHaveCount(0);
  await tabs.getByRole("tab", { name: "API operations", exact: true }).click();
  await expect(configuration.getByText("No API operations declared for this server.")).toBeVisible();
  await tabs.getByRole("tab", { name: "Runtime", exact: true }).click();

  const overview = configuration.getByRole("tabpanel", { name: "Runtime" });
  const http = overview.getByRole("switch", { name: "HTTP (Fastify)" });
  const workers = overview.getByRole("region", { name: "Workers", exact: true });
  await expect(workers).toHaveAttribute("data-muted", "true");
  await http.check();
  await overview.getByRole("switch", { name: "Schedule", exact: true }).check();
  await workers.getByRole("switch", { name: "Workers", exact: true }).check();
  await expect(workers).not.toHaveAttribute("data-muted", "true");
  await expect(overview.getByRole("textbox")).toHaveCount(0);
  expect(await overview.evaluate((element) => element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight)).toBe(true);
  await expect(overview.getByRole("button", { name: "Configure Workers" })).toBeInViewport();
  await expect(configuration.getByText("Applicable rules", { exact: true })).toHaveCount(0);

  const help = overview.getByRole("button", { name: "About HTTP", exact: true });
  await help.focus();
  await help.press("Enter");
  await expect(page.getByRole("dialog", { name: "About HTTP" })).toContainText("register-http.ts");
  await page.keyboard.press("Escape");

  const configure = overview.getByRole("button", { name: "Configure HTTP", exact: true });
  await configure.click();
  const panel = configuration.getByRole("complementary", { name: "HTTP settings", exact: true });
  await expect(panel).toBeFocused();
  await panel.getByRole("checkbox", { name: "HTTP module inventory" }).check();
  await expect(panel).toContainText("services/api/src/modules/inventory/register-http.ts");
  await panel.getByRole("button", { name: "Edit setup" }).click();
  const setup = page.getByRole("dialog", { name: "Edit Fastify setup" });
  await setup.getByRole("textbox", { name: "Factory file" }).fill("../invalid.ts");
  await setup.getByRole("button", { name: "Save changes" }).click();
  await expect(setup.getByRole("alert")).toContainText("application-relative source file");
  await setup.getByRole("textbox", { name: "Factory file" }).fill("src/app/assembly/create-http.ts");
  await setup.getByRole("textbox", { name: "Factory export" }).fill("default");
  await setup.getByRole("combobox", { name: "Route registration" }).selectOption("autoload");
  await expect(setup.getByRole("textbox", { name: "Autoload entries" })).toHaveValue("src/modules/*/register-http.ts");
  await setup.getByRole("button", { name: "Save changes" }).click();
  await expect(setup).toBeHidden();
  await expect(panel).toContainText("services/api/src/app/assembly/create-http.ts");

  const rateLimit = panel.locator('[data-option-id="rate-limit"]');
  await expect(rateLimit).toHaveAttribute("data-muted", "true");
  await rateLimit.getByRole("switch").check();
  await expect(rateLimit).not.toHaveAttribute("data-muted", "true");
  await rateLimit.getByRole("spinbutton", { name: "Maximum requests" }).fill("12");
  await rateLimit.getByRole("spinbutton", { name: "Window in milliseconds" }).fill("30000");
  await expect(panel.getByRole("region", { name: "HTTP option effects" })).toContainText("Change preview");
  await expect(panel.getByRole("region", { name: "HTTP option effects" })).toContainText("rate-limit");
  await panel.getByRole("button", { name: "Save HTTP options" }).click();
  await expect(panel.getByText("HTTP options saved.")).toBeVisible();

  await panel.getByRole("button", { name: "Close HTTP settings" }).click();
  await expect(configure).toBeFocused();
  await configure.click();
  await expect(configuration.getByRole("complementary", { name: "HTTP settings", exact: true }).locator('[data-option-id="rate-limit"]')).toContainText("12 requests per 30000 ms");
  await configuration.getByRole("button", { name: "Close HTTP settings" }).click();
  expect(await savedArchitecture(page)).toMatchObject({ fastify: {
    registration: "autoload", entry: { file: "src/app/assembly/create-http.ts", export: "default" },
    modules: { inventory: "src/modules/inventory/register-http.ts" },
    options: { rateLimit: { max: 12, timeWindowMs: 30000 } },
  } });
  const exported = await savedDesign(page);
  expect(exported.config.architectureVersion).toBe(2);
  const httpExtension = exported.config.applications.api.architecture.extensions.http;
  if (!httpExtension || typeof httpExtension !== "object") throw new Error("Expected the canonical HTTP extension.");
  expect(httpExtension.decisions["rate-limit"]).toEqual({ max: 12, timeWindowMs: 30000 });
  await page.getByRole("combobox", { name: "Active owner", exact: true }).selectOption("services/admin");
  await expect(tabs.getByRole("tab", { name: "Project" })).toHaveAttribute("aria-selected", "true");
  await tabs.getByRole("tab", { name: "Runtime" }).click();
  await expect(overview.getByRole("switch", { name: "Schedule" })).not.toBeChecked();
});

test("creates and edits scheduled jobs and workers with a separate startup and a custom adapter", async ({ page }) => {
  await openServer(page);
  const configuration = page.getByRole("complementary", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "Runtime", exact: true }).click();
  const schedule = configuration.getByRole("switch", { name: "Schedule", exact: true });
  await schedule.check();
  await configuration.getByRole("switch", { name: "Workers", exact: true }).check();
  await configuration.getByRole("button", { name: "Configure Schedule", exact: true }).click();
  const schedulePanel = configuration.getByRole("complementary", { name: "Schedule settings", exact: true });
  await schedulePanel.getByRole("button", { name: "Add scheduled job" }).click();
  const job = page.getByRole("dialog", { name: "Add scheduled job" });
  await job.getByRole("textbox", { name: "Job ID" }).fill("refresh-inventory");
  await job.getByRole("combobox", { name: "Runs" }).selectOption("daily");
  await job.getByLabel("Time", { exact: true }).fill("07:30");
  await job.getByRole("textbox", { name: "Time zone" }).fill("Europe/Warsaw");
  await job.getByRole("combobox", { name: "Handler module" }).selectOption("inventory");
  await job.getByRole("textbox", { name: "Handler export" }).fill("refreshInventory");
  await job.getByRole("button", { name: "Add job", exact: true }).click();
  await expect(schedulePanel.getByText("Daily at 07:30 · Europe/Warsaw")).toBeVisible();

  await schedulePanel.getByRole("button", { name: "Edit scheduled job refresh-inventory" }).click();
  const editJob = page.getByRole("dialog", { name: "Edit scheduled job" });
  await expect(editJob.getByLabel("Time", { exact: true })).toHaveValue("07:30");
  await editJob.getByRole("textbox", { name: "Handler export" }).fill("rebuildInventory");
  await editJob.getByRole("button", { name: "Save changes" }).click();
  await expect(schedulePanel.getByText("inventory · rebuildInventory")).toBeVisible();

  await configuration.getByRole("button", { name: "Configure Workers", exact: true }).click();
  const workerPanel = configuration.getByRole("complementary", { name: "Workers settings", exact: true });
  await expect(schedulePanel).toBeHidden();
  await expect(workerPanel.getByRole("button", { name: "Add consumer" })).toBeDisabled();
  await workerPanel.getByRole("button", { name: "Add queue" }).click();
  const queue = page.getByRole("dialog", { name: "Add queue" });
  await queue.getByRole("textbox", { name: "Queue name" }).fill("order-confirmations");
  await queue.getByRole("button", { name: "Add queue" }).click();
  await workerPanel.getByRole("button", { name: "Add consumer" }).click();
  const consumer = page.getByRole("dialog", { name: "Add consumer" });
  await consumer.getByRole("textbox", { name: "Consumer ID" }).fill("send-confirmations");
  await consumer.getByRole("combobox", { name: "Queue" }).selectOption("order-confirmations");
  await consumer.getByRole("combobox", { name: "Handler module" }).selectOption("orders");
  await consumer.getByRole("textbox", { name: "Handler export" }).fill("sendConfirmation");
  await consumer.getByRole("button", { name: "Add consumer" }).click();
  await expect(workerPanel.getByRole("button", { name: "Remove queue order-confirmations" })).toBeDisabled();

  await workerPanel.getByRole("button", { name: "Edit adapter" }).click();
  const adapter = page.getByRole("dialog", { name: "Edit queue adapter" });
  await adapter.getByRole("combobox", { name: "Queue adapter" }).selectOption("custom");
  await adapter.getByRole("textbox", { name: "Adapter file" }).fill("src/app/plugins/redis-queue.ts");
  await adapter.getByRole("textbox", { name: "Adapter export" }).fill("createRedisQueue");
  await adapter.getByRole("textbox", { name: "Queue libraries" }).fill("bullmq, ioredis");
  await adapter.getByRole("button", { name: "Save changes" }).click();
  await expect(workerPanel.getByText("services/api/src/app/plugins/redis-queue.ts")).toBeVisible();

  await workerPanel.getByRole("button", { name: "Edit startup" }).click();
  const startup = page.getByRole("dialog", { name: "Edit startup" });
  await startup.getByRole("textbox", { name: "Startup file" }).fill("src/app/bootstrap/worker-process.ts");
  await startup.getByRole("combobox", { name: "How it starts" }).selectOption("top-level");
  await startup.getByRole("button", { name: "Save changes" }).click();
  await expect(workerPanel.getByText("services/api/src/app/bootstrap/worker-process.ts")).toBeVisible();
  expect(await savedArchitecture(page)).toMatchObject({
    schedule: { jobs: [{ id: "refresh-inventory", handler: { module: "inventory", export: "rebuildInventory" }, schedule: { time: "07:30", timeZone: "Europe/Warsaw" } }] },
    workers: {
      bootstrap: { file: "src/app/bootstrap/worker-process.ts", export: null },
      queues: ["order-confirmations"], consumers: [{ id: "send-confirmations", queue: "order-confirmations",
        handler: { module: "orders", export: "sendConfirmation" } }],
      adapter: { kind: "custom", file: "src/app/plugins/redis-queue.ts", export: "createRedisQueue" },
      libraries: ["bullmq", "ioredis"],
    },
  });
  await workerPanel.getByRole("button", { name: "Remove consumer send-confirmations" }).click();
  await workerPanel.getByRole("button", { name: "Remove queue order-confirmations" }).click();
  await expect(workerPanel.getByText("order-confirmations", { exact: true })).toHaveCount(0);

  await schedule.click();
  const turnOff = page.getByRole("alertdialog", { name: "Turn off Schedule?" });
  await turnOff.getByRole("button", { name: "Cancel" }).click();
  await expect(schedule).toBeChecked();
  await schedule.click();
  await turnOff.getByRole("button", { name: "Turn off", exact: true }).click();
  await expect(schedule).not.toBeChecked();
  expect(await savedArchitecture(page)).not.toHaveProperty("schedule");
});

test("opens and closes settings inside the narrow configuration dialog", async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 820 });
  await openServer(page, true);
  const configuration = page.getByRole("dialog", { name: "Configuration", exact: true });
  await configuration.getByRole("tab", { name: "Runtime", exact: true }).click();
  await configuration.getByRole("switch", { name: "Schedule", exact: true }).check();
  const configure = configuration.getByRole("button", { name: "Configure Schedule" });
  await configure.click();
  const panel = configuration.getByRole("complementary", { name: "Schedule settings", exact: true });
  await expect(panel).toBeVisible();
  await expect(configuration.getByRole("tablist", { name: "Configuration categories" })).toBeHidden();
  await panel.getByRole("button", { name: "Add scheduled job" }).click();
  const form = page.getByRole("dialog", { name: "Add scheduled job", exact: true });
  await expect(form.getByRole("textbox", { name: "Job ID" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(configuration).toBeVisible();
  await expect(configure).toBeFocused();
});
