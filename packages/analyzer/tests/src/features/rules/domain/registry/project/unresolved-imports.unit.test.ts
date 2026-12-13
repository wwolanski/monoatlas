import { describe, it } from "vitest";

import { unresolvedImports } from "#src/features/rules/domain/registry/project/unresolved-imports.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("DEPS-004 unresolvedImports", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(unresolvedImports, {
      code: "DEPS-004",
      provider: "knip",
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [
        {
          provider: "knip",
          integration: "cli",
          rule: "unresolved",
        },
      ],
    });
  });
});

