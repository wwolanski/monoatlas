import { defineConfig } from "vitest/config";
import workspaceTestConfig from "./vitest.config.js";

// Keep CLI and structural integration tests: they exercise analyzer contracts too.
export default function analyzerCoverageConfig() {
  const config = workspaceTestConfig();
  return defineConfig({
    ...config,
    test: {
      ...config.test,
      maxWorkers: process.env.GITHUB_ACTIONS === "true" ? Math.min(2, config.test.maxWorkers) : config.test.maxWorkers,
      testTimeout: 60_000,
      coverage: {
        provider: "v8",
        include: ["packages/analyzer/src/**/*.{ts,mts}"],
        exclude: ["**/*.json", "**/*.d.{ts,mts}"],
        reporter: ["text", "html", "lcov", "json", "json-summary"],
        reportsDirectory: "coverage/analyzer",
      },
    },
  });
}
