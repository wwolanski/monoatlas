import { describe, it } from "vitest";

import { domainToInfrastructure } from "#src/features/rules/domain/registry/architecture/domain-to-infrastructure.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-002 domainToInfrastructure", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(domainToInfrastructure, {
      code: "BOUNDARY-002",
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

