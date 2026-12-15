import { fileURLToPath, URL } from "node:url";
import { defineProject } from "vitest/config";
import { loadBrowserOperationCatalog } from "@monoatlas/cli/operations";

const browserOperationCatalog = JSON.stringify(await loadBrowserOperationCatalog());

export default defineProject({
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
  },
});
