import { defineConfig } from "vitest/config";
import config from "./vitest.config.js";

// Keep CLI and structural integration tests: they exercise analyzer contracts too.
export default defineConfig({
  ...config,
  test: {
    ...config.test,
    coverage: {
      provider: "v8",
      include: ["packages/analyzer/src/**/*.{js,mjs,ts,mts}"],
      exclude: ["**/*.json", "**/*.d.{ts,mts}"],
      reporter: ["text", "html", "lcov", "json", "json-summary"],
      reportsDirectory: "coverage/analyzer",
    },
  },
});
