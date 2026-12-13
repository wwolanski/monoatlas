import { describe, it } from "vitest";

import { unusedExports } from "#src/features/rules/domain/registry/project/unused-exports.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("DEAD-002 unusedExports", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(unusedExports, {
      code: "DEAD-002",
      provider: "knip",
      certainty: "static-approximation",
      defaultSeverity: "warning",
      executors: [
        {
          provider: "knip",
          integration: "cli",
          rule: "exports",
        },
      ],
    });
  });
});

