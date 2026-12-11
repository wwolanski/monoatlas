import { describe, it } from "vitest";

import { testsMessages } from "#src/domain/rules/registry/tests/index.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("TEST-002 testOnlyPublicExport", () => {
  it("keeps the stable registry identity and native executor", () => {
    expectRegistryRule(testsMessages.testOnlyPublicExport, {
      code: "TEST-002",
      provider: "monoatlas",
      certainty: "static-approximation",
      defaultSeverity: "warning",
      executors: [
        {
          provider: "monoatlas",
          integration: "native",
          rule: "test-only-public-export",
          file: "src/infrastructure/repository/checks/test-only-public-exports.js",
        },
      ],
    });
  });
});
