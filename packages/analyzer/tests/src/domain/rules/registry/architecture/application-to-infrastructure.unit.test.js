import { describe, it } from "vitest";

import { applicationToInfrastructure } from "#src/domain/rules/registry/architecture/application-to-infrastructure.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-004 applicationToInfrastructure", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(applicationToInfrastructure, {
      code: "BOUNDARY-004",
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

