import { describe, it } from "vitest";

import { domainToApplication } from "#src/features/rules/domain/registry/architecture/domain-to-application.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-001 domainToApplication", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(domainToApplication, {
      code: "BOUNDARY-001",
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

