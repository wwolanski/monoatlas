import { describe, it } from "vitest";

import { clientTestRules } from "@/domain/rules/registry/tests/client-testing.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("atomic client testing registry rules", () => {
  it.each([
    ["testsOutsideSource", "TEST-005", "TEST", "file-presence", "client-test-layout"],
    ["mirroredTestDirectories", "TEST-006", "TEST", "directory-layout", "client-test-layout"],
    ["requiredTestFiles", "TEST-007", "TEST", "file-presence", "client-test-required-files"],
    ["exactRunnerCoverageVersion", "DEPS-014", "DEPS", "package-manifest", "client-test-tooling"],
  ])("declares %s as a fixed native requirement", (name, code, family, subject, executor) => {
    expectRegistryRule(clientTestRules[name], {
      code, family, subject, provider: "repoatlas", certainty: "deterministic", defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "native", rule: executor, file: "src/infrastructure/repository/checks/client-testing.js" }],
    });
  });
});
