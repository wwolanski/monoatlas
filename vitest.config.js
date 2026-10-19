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
    environment: "node",
    include: ["packages/*/tests/**/*.test.js", "apps/web/tests/unit/**/*.test.{ts,tsx}", "tests/structure/**/*.test.js"],
  },
});
