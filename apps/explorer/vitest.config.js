import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import { defineProject } from "vitest/config";
import { loadBrowserOperationCatalog } from "@monoatlas/cli/operations";

const browserOperationCatalog = JSON.stringify(await loadBrowserOperationCatalog());
const { version: productVersion } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

export default defineProject({
  root: fileURLToPath(new URL(".", import.meta.url)),
  define: {
    __MONOATLAS_OPERATION_CATALOG__: browserOperationCatalog,
    __MONOATLAS_VERSION__: JSON.stringify(productVersion),
  },
  resolve: {
    alias: { "@explorer/": fileURLToPath(new URL("./src/", import.meta.url)) },
  },
  test: {
    name: "explorer",
    maxWorkers: 1,
    environment: "jsdom",
    include: ["tests/**/*.{unit,integration}.test.{ts,tsx}"],
    exclude: ["tests/e2e/**"],
    setupFiles: ["tests/setup.ts"],
    clearMocks: true,
    restoreMocks: true,
    unstubGlobals: true,
    unstubEnvs: true,
  },
});
