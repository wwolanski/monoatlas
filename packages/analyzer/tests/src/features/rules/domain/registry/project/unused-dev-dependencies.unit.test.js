import { describe, it } from "vitest";

import { unusedDevDependencies } from "#src/features/rules/domain/registry/project/unused-dev-dependencies.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("DEPS-002 unusedDevDependencies", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(unusedDevDependencies, {
      code: "DEPS-002",
      provider: "knip",
      certainty: "static-approximation",
      defaultSeverity: "warning",
      executors: [
        {
          provider: "knip",
          integration: "cli",
          rule: "devDependencies",
        },
      ],
    });
  });
});

