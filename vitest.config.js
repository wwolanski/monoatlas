import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: {
    "#src/features/analysis/domain/run-validators.js": fileURLToPath(new URL("./packages/analyzer/dist/features/analysis/domain/run-validators.js", import.meta.url)),
    "#src/": fileURLToPath(new URL("./packages/analyzer/src/", import.meta.url)),
    "#tests/": fileURLToPath(new URL("./packages/analyzer/tests/", import.meta.url)),
    "#cli/": fileURLToPath(new URL("./packages/cli/src/", import.meta.url)),
    "@web/": fileURLToPath(new URL("./apps/web/src/", import.meta.url)),
    "@cli/": fileURLToPath(new URL("./packages/cli/src/", import.meta.url)),
    "@/": fileURLToPath(new URL("./packages/analyzer/src/", import.meta.url)),
  } },
  test: {
    ...(process.env.MONOATLAS_VITEST_JSON_REPORT ? {
      reporters: ["default", "json"],
      outputFile: { json: process.env.MONOATLAS_VITEST_JSON_REPORT },
    } : {}),
    // Leave CPU and memory for analyzers and TypeScript workers started by CLI fixtures.
    maxWorkers: 6,
    // Keep package imports on Node's conditions and aliases, including in child processes.
    server: { deps: { external: [/\/packages\/(?:analyzer|cli)\/dist\//] } },
    projects: [
      { extends: true, test: { name: "packages", environment: "node",
        include: ["packages/{analyzer,cli}/tests/**/*.{unit,integration}.test.{js,mjs,ts,mts}",
          "tests/{scripts,integration}/**/*.{unit,integration}.test.{js,mjs,ts,mts}"] } },
      { extends: true, test: { name: "workspace-routes", environment: "node",
        include: ["packages/workspace-routes/tests/**/*.unit.test.ts"] } },
      { extends: true, test: { name: "server", environment: "node",
        include: ["apps/server/tests/**/*.integration.test.ts"] } },
      "apps/web/vitest.config.js",
    ],
    coverage: { provider: "v8", include: ["apps/web/src/**/*.{ts,tsx}"],
      exclude: ["**/*.d.ts"], reporter: ["text", "html", "lcov"], reportsDirectory: "coverage/web" },
  },
});
