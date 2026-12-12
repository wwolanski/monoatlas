import { describe, it } from "vitest";

import { testsMessages } from "#src/features/rules/domain/registry/tests/index.js";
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
          file: "src/features/analysis/infrastructure/adapters/out/checks/test-only-public-exports.js",
        },
      ],
    });
  });
});
