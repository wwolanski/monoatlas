import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // Each worker starts Chromium; CPU-based defaults can exhaust a desktop's RAM.
  workers: 1,
  retries: 0,
  reporter: process.env.REPOATLAS_PLAYWRIGHT_JSON_REPORT
    ? [["list"], ["json", { outputFile: process.env.REPOATLAS_PLAYWRIGHT_JSON_REPORT }]] : "list",
  use: { headless: true, baseURL: "http://127.0.0.1:5566", trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 } } }],
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 5566 --strictPort",
    url: "http://127.0.0.1:5566/structure.html",
    reuseExistingServer: !process.env.CI,
  },
});
