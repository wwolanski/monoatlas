import { defineMessage } from "#src/domain/rules/registry/define-message.js";

const make = (code, family, subject, summary, reason, fix, rule) => defineMessage({
  code, family, subject, summary, reason, fix,
  capability: code.startsWith("DEPS-") ? "project.dependencies.testing" : "tests.client.layout",
  certainty: "deterministic",
  tags: code.startsWith("DEPS-") ? ["dependencies", "tests", "client"] : ["tests", "repository-structure", "client"],
  executors: [{ provider: "repoatlas", integration: "native", rule, file: "src/infrastructure/repository/checks/client-testing.js" }],
});

export const clientTestRules = {
  testsOutsideSource: make("TEST-005", "TEST", "file-presence",
    "Client tests must live outside production source.",
    "Keeping tests outside production source preserves a clear boundary between shipped code and its tests.",
    "Move each test file to the configured client test root, preserving its relative path.", "client-test-layout"),
  mirroredTestDirectories: make("TEST-006", "TEST", "directory-layout",
    "Non-E2E client test directories must mirror existing production responsibilities.",
    "A mirrored directory connects each client test to the source responsibility it tests.",
    "Move the test beneath the test directory that mirrors its existing source responsibility; keep browser journeys in the E2E subtree.", "client-test-layout"),
  requiredTestFiles: make("TEST-007", "TEST", "file-presence",
    "Files required by the selected testing plan must exist as regular files.",
    "The selected plan depends on its configuration and setup files being available to the test runner.",
    "Create each missing required file at the path reported by RepoAtlas.", "client-test-required-files"),
  exactRunnerCoverageVersion: make("DEPS-014", "DEPS", "package-manifest",
    "Installed Vitest and its selected V8 coverage provider must have the same exact version.",
    "Vitest and its selected coverage provider need matching releases to work as one test toolchain.",
    "Install the same exact version of Vitest and @vitest/coverage-v8 in the owning package.", "client-test-tooling"),
};
