import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/web-e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  use: { baseURL: "http://127.0.0.1:5566", trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 } } },
    { name: "mobile", use: { ...devices["Pixel 5"], viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 5566 --strictPort --open=false",
    url: "http://127.0.0.1:5566/src/web/structure.html",
    reuseExistingServer: !process.env.CI,
  },
});
