import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: {
    "@web/": fileURLToPath(new URL("./apps/web/src/", import.meta.url)),
    "@cli/": fileURLToPath(new URL("./packages/cli/src/", import.meta.url)),
    "@/": fileURLToPath(new URL("./packages/analyzer/src/", import.meta.url)),
    "@tests/": fileURLToPath(new URL("./packages/analyzer/tests/", import.meta.url)),
  } },
  test: {
    // CLI integration fixtures start their own analyzers and TypeScript workers.
    // Bound outer concurrency to avoid exhausting resources on high-core hosts.
    maxWorkers: 4,
    projects: [
      { extends: true, test: { name: "packages", environment: "node",
        include: ["packages/*/tests/**/*.test.js", "tests/structure/**/*.test.js"] } },
      { extends: true, test: { name: "web", environment: "jsdom",
        include: ["apps/web/tests/**/*.{test,spec}.{ts,tsx}"],
        exclude: ["apps/web/tests/e2e/**"], setupFiles: ["apps/web/tests/setup.ts"],
        clearMocks: true, restoreMocks: true, unstubGlobals: true, unstubEnvs: true } },
    ],
    coverage: { provider: "v8", include: ["apps/web/src/**/*.{ts,tsx}"],
      exclude: ["**/*.d.ts"], reporter: ["text", "html", "lcov"], reportsDirectory: "coverage/web" },
  },
});
