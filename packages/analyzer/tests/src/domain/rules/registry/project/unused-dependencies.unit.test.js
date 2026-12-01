import { describe, it } from "vitest";

import { unusedDependencies } from "#src/domain/rules/registry/project/unused-dependencies.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("DEPS-001 unusedDependencies", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(unusedDependencies, {
      code: "DEPS-001",
      provider: "knip",
      certainty: "static-approximation",
      defaultSeverity: "warning",
      executors: [
        {
          provider: "knip",
          integration: "cli",
          rule: "dependencies",
        },
      ],
    });
  });
});

