import { describe, it } from "vitest";

import { unusedEnumMembers } from "#src/features/rules/domain/registry/project/unused-enum-members.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("DEAD-004 unusedEnumMembers", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(unusedEnumMembers, {
      code: "DEAD-004",
      provider: "knip",
      certainty: "static-approximation",
      defaultSeverity: "warning",
      executors: [
        {
          provider: "knip",
          integration: "cli",
          rule: "enumMembers",
        },
      ],
    });
  });
});

