import { describe, expect, it } from "vitest";

import { clientTestRules } from "#src/features/rules/domain/registry/tests/client-testing.js";
import { testingSystemMessages } from "#src/features/rules/domain/registry/tests/testing-system.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("atomic client testing registry rules", () => {
  it.each([
    ["testsOutsideSource", "TEST-005", "TEST", "file-presence", "client-test-layout"],
    ["requiredTestFiles", "TEST-007", "TEST", "file-presence", "client-test-required-files"],
    ["exactRunnerCoverageVersion", "DEPS-014", "DEPS", "package-manifest", "client-test-tooling"],
  ] as const)("declares %s as a fixed native requirement", (name, code, family, subject, executor) => {
    expect(clientTestRules[name]).toMatchObject({ family, subject });
    expectRegistryRule(clientTestRules[name], {
      code, provider: "monoatlas", certainty: "deterministic", defaultSeverity: "error",
      executors: [{ provider: "monoatlas", integration: "native", rule: executor, file: "src/features/analysis/infrastructure/adapters/out/checks/client-testing.js" }],
    });
  });

  it("declares the shared owner mirror rule with both static checkers", () => {
    expectRegistryRule(testingSystemMessages.mirroredTestDirectories, {
      code: "TEST-008", provider: "monoatlas", certainty: "deterministic", defaultSeverity: "error",
      executors: [
        { provider: "monoatlas", integration: "native", rule: "testing-system", file: "src/features/testing/infrastructure/adapters/out/repository/testing-system.js" },
        { provider: "monoatlas", integration: "native", rule: "client-test-layout", file: "src/features/analysis/infrastructure/adapters/out/checks/client-testing.js" },
      ],
    });
  });
});
