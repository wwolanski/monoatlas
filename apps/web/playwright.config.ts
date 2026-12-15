import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";

export default defineConfig({
  testDir: "./tests/e2e",
  // Both browser suites declare a single private service per run.
  workers: 1,
  forbidOnly: true,
  reporter: process.env.MONOATLAS_PLAYWRIGHT_JSON_REPORT
    ? [["list"], ["json", { outputFile: process.env.MONOATLAS_PLAYWRIGHT_JSON_REPORT }]] : "list",
  outputDir: process.env.MONOATLAS_PLAYWRIGHT_OUTPUT_DIR
    ? path.resolve(process.env.MONOATLAS_PLAYWRIGHT_OUTPUT_DIR)
    : path.join(tmpdir(), `monoatlas-playwright-${randomUUID()}`),
  projects: [{ name: "web", use: { browserName: "chromium" } }],
  use: { viewport: { width: 1440, height: 900 }, screenshot: "only-on-failure", trace: "retain-on-failure" },
});
