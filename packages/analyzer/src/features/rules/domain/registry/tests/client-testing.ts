import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

const make = (code: string, family: string, subject: string, summary: string, reason: string, fix: string, rule: string) => defineMessage({
  code, family, subject, summary, reason, fix,
  capability: code.startsWith("DEPS-") ? "project.dependencies.testing" : "tests.client.layout",
  certainty: "deterministic",
  tags: code.startsWith("DEPS-") ? ["dependencies", "tests"] : ["tests", "repository-structure"],
  executors: [{ provider: "monoatlas", integration: "native", rule, file: "src/features/analysis/infrastructure/checks/client-testing.js" },
    ...(code === "TEST-005" ? [{ provider: "monoatlas", integration: "native", rule: "testing-system", file: "src/features/testing/infrastructure/repository/testing-system.js" }] : [])],
});

export const clientTestRules = {
  testsOutsideSource: make("TEST-005", "TEST", "file-presence",
    "Tests must live outside production source when their profile declares separate test roots.",
    "Keeping tests outside production source preserves a clear boundary between shipped code and its tests.",
    "Move each test file to the configured test root, preserving its owner-relative responsibility path.", "client-test-layout"),
  requiredTestFiles: make("TEST-007", "TEST", "file-presence",
    "Files required by the selected testing plan must exist as regular files.",
    "The selected plan depends on its configuration and setup files being available to the test runner.",
    "Create each missing required file at the path reported by MonoAtlas.", "client-test-required-files"),
  exactRunnerCoverageVersion: make("DEPS-014", "DEPS", "package-manifest",
    "Installed Vitest and its selected V8 coverage provider must have the same exact version.",
    "Vitest and its selected coverage provider need matching releases to work as one test toolchain.",
    "Install the same exact version of Vitest and @vitest/coverage-v8 in the owning package.", "client-test-tooling"),
};
