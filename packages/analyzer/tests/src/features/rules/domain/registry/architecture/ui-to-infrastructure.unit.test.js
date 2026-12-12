import { describe, it } from "vitest";

import { uiToInfrastructure } from "#src/features/rules/domain/registry/architecture/ui-to-infrastructure.js";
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
          file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
        },
      ],
    });
  });
});

