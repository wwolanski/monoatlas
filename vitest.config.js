import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

import webTestProject from "./apps/web/vitest.config.js";

export default function workspaceTestConfig() {
  const web = webTestProject();
  const { maxWorkers, maxConcurrency } = web.test;
  return defineConfig({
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
      maxWorkers,
      maxConcurrency,
      pool: "forks",
      isolate: true,
      fileParallelism: true,
      sequence: { concurrent: false },
      // Keep package imports on Node's conditions and aliases, including in child processes.
      server: { deps: { external: [/\/packages\/(?:analyzer|cli)\/dist\//] } },
      projects: [
        { extends: true, test: { name: "packages-unit", environment: "node",
          testTimeout: 30_000, hookTimeout: 30_000,
          include: ["packages/{analyzer,cli}/tests/**/*.unit.test.{ts,mts}",
            "tests/{scripts,integration}/**/*.unit.test.{js,mjs,ts,mts}"] } },
        { extends: true, test: { name: "packages-integration", environment: "node",
          // A case can include several isolated analyzer, compiler and CLI processes.
          testTimeout: 180_000, hookTimeout: 60_000,
          include: ["packages/{analyzer,cli}/tests/**/*.integration.test.{ts,mts}",
            "tests/{scripts,integration}/**/*.integration.test.{js,mjs,ts,mts}"] } },
        { extends: true, test: { name: "workspace-routes", environment: "node",
          include: ["packages/workspace-routes/tests/**/*.unit.test.ts"] } },
        { extends: true, test: { name: "server", environment: "node",
          include: ["apps/server/tests/**/*.integration.test.ts"] } },
        { ...web, test: { ...web.test, maxWorkers } },
      ],
      coverage: { provider: "v8", include: ["apps/web/src/**/*.{ts,tsx}"],
        exclude: ["**/*.d.ts"], reporter: ["text", "html", "lcov"], reportsDirectory: "coverage/web" },
    },
  });
}
