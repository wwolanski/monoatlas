import { describe, it } from "vitest";

import { domainToInfrastructureFramework } from "@/domain/rules/registry/architecture/domain-to-infrastructure-framework.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("BOUNDARY-012 domainToInfrastructureFramework", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(domainToInfrastructureFramework, {
      code: "BOUNDARY-012",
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

