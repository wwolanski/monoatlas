import { fileURLToPath, URL } from "node:url";
import { defineProject } from "vitest/config";
import { loadBrowserOperationCatalog } from "@monoatlas/cli/operations";
import { vitestProjectLimits } from "../../scripts/test-resources.mjs";

const browserOperationCatalog = JSON.stringify(await loadBrowserOperationCatalog());
// Tools such as Knip import this module without starting any test workers.
export default function webTestProject() {
  const testBudget = vitestProjectLimits();
  return defineProject({
    root: fileURLToPath(new URL(".", import.meta.url)),
    define: {
      __MONOATLAS_OPERATION_CATALOG__: browserOperationCatalog,
      __MONOATLAS_VERSION__: JSON.stringify(""),
    },
    resolve: {
      alias: { "@web/": fileURLToPath(new URL("./src/", import.meta.url)) },
    },
    test: {
      name: "web",
      environment: "jsdom",
      include: ["tests/**/*.{unit,integration}.test.{ts,tsx}"],
      exclude: ["tests/e2e/**"],
      setupFiles: [fileURLToPath(new URL("./tests/setup.ts", import.meta.url))],
      clearMocks: true,
      restoreMocks: true,
      unstubGlobals: true,
      unstubEnvs: true,
      maxWorkers: testBudget.maxWorkers,
      maxConcurrency: testBudget.maxConcurrency ?? undefined,
      sequence: { concurrent: false },
    },
  });
}
