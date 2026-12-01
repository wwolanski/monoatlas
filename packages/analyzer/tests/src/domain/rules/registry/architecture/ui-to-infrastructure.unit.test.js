import { describe, it } from "vitest";

import { uiToInfrastructure } from "#src/domain/rules/registry/architecture/ui-to-infrastructure.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-006 uiToInfrastructure", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(uiToInfrastructure, {
      code: "BOUNDARY-006",
      provider: "eslint-plugin-boundaries",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "eslint-plugin-boundaries",
          integration: "eslint-plugin",
          rule: "boundaries/dependencies",
          file: "src/infrastructure/eslint/create-config.js",
        },
      ],
    });
  });
});

