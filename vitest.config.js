import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: {
    "@web/": fileURLToPath(new URL("./apps/web/src/", import.meta.url)),
    "@cli/": fileURLToPath(new URL("./packages/cli/src/", import.meta.url)),
    "@/": fileURLToPath(new URL("./packages/analyzer/src/", import.meta.url)),
  } },
  test: {
    ...(process.env.MONOATLAS_VITEST_JSON_REPORT ? {
      reporters: ["default", "json"],
      outputFile: { json: process.env.MONOATLAS_VITEST_JSON_REPORT },
    } : {}),
    // CLI integration fixtures start their own analyzers and TypeScript workers.
    maxWorkers: 1,
    projects: [
      { extends: true, test: { name: "packages", environment: "node",
        include: ["packages/*/tests/**/*.{unit,integration}.test.js",
          "tests/{scripts,integration}/**/*.{unit,integration}.test.js"] } },
      { extends: true, test: { name: "workspace-routes", environment: "node",
        include: ["packages/workspace-routes/tests/**/*.unit.test.ts"] } },
      { extends: true, test: { name: "server", environment: "node",
        include: ["apps/server/tests/**/*.integration.test.ts"] } },
      "apps/explorer/vitest.config.js",
      "apps/web/vitest.config.js",
    ],
    coverage: { provider: "v8", include: ["apps/web/src/**/*.{ts,tsx}"],
      exclude: ["**/*.d.ts"], reporter: ["text", "html", "lcov"], reportsDirectory: "coverage/web" },
  },
});
