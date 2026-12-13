import { describe, it } from "vitest";

import { unusedTypes } from "#src/features/rules/domain/registry/project/unused-types.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("DEAD-003 unusedTypes", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(unusedTypes, {
      code: "DEAD-003",
      provider: "knip",
      certainty: "static-approximation",
      defaultSeverity: "warning",
      executors: [
        {
          provider: "knip",
          integration: "cli",
          rule: "types",
        },
      ],
    });
  });
});

