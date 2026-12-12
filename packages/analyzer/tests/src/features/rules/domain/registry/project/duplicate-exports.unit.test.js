import { describe, it } from "vitest";

import { duplicateExports } from "#src/features/rules/domain/registry/project/duplicate-exports.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("DEAD-005 duplicateExports", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(duplicateExports, {
      code: "DEAD-005",
      provider: "knip",
      certainty: "static-approximation",
      defaultSeverity: "warning",
      executors: [
        {
          provider: "knip",
          integration: "cli",
          rule: "duplicates",
        },
      ],
    });
  });
});

