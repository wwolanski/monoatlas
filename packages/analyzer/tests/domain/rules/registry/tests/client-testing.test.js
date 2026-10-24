import { describe, expect, it } from "vitest";

import { clientTestLayout, clientTestTooling } from "@/domain/rules/registry/tests/client-testing.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("client testing registry rules", () => {
  it("declares TEST-003 with its native layout provider", () => {
    expectRegistryRule(clientTestLayout, {
      code: "TEST-003",
      provider: "repoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "native", rule: "client-test-layout", file: "src/infrastructure/repository/checks/client-testing.js" }],
    });
  });

  it("declares TEST-004 with its native tooling provider", () => {
    expectRegistryRule(clientTestTooling, {
      code: "TEST-004",
      provider: "repoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "native", rule: "client-test-tooling", file: "src/infrastructure/repository/checks/client-testing.js" }],
    });
    expect(clientTestTooling.fix).toContain("does not execute configuration files or tests");
  });
});
