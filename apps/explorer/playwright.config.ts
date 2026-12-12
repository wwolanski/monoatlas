import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:5578";

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  forbidOnly: true,
  reporter: process.env.MONOATLAS_PLAYWRIGHT_JSON_REPORT
    ? [["list"], ["json", { outputFile: process.env.MONOATLAS_PLAYWRIGHT_JSON_REPORT }]] : "list",
  projects: [{ name: "explorer", use: { browserName: "chromium" } }],
  use: { baseURL, viewport: { width: 1440, height: 900 }, screenshot: "only-on-failure", trace: "retain-on-failure" },
  webServer: {
    command: "npm run dev --workspace @monoatlas/explorer -- --host 127.0.0.1 --port 5578 --strictPort",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
});
