import { describe, it } from "vitest";

import { domainToInfrastructureFramework } from "#src/domain/rules/registry/architecture/domain-to-infrastructure-framework.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-012 domainToInfrastructureFramework", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(domainToInfrastructureFramework, {
      code: "BOUNDARY-012",
      provider: null,
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "eslint-plugin-boundaries",
          integration: "eslint-plugin",
          rule: "boundaries/dependencies",
          file: "src/infrastructure/eslint/create-config.js",
        },
        {
          provider: "repoatlas",
          integration: "custom-eslint-rule",
          rule: "local/package-domain-infrastructure-boundary",
          messageIds: ["violation"],
          file: "src/infrastructure/eslint/rules/architecture/core-boundaries.js",
        },
      ],
    });
  });
});

