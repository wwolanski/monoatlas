import { describe, it } from "vitest";

import { privateInfrastructure } from "#src/features/rules/domain/registry/architecture/private-infrastructure.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-008 privateInfrastructure", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(privateInfrastructure, {
      code: "BOUNDARY-008",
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

