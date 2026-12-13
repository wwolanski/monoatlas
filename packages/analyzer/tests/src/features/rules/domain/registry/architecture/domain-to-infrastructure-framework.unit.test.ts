import { describe, it } from "vitest";

import { domainToInfrastructureFramework } from "#src/features/rules/domain/registry/architecture/domain-to-infrastructure-framework.js";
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
          file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
        },
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "local/package-domain-infrastructure-boundary",
          messageIds: ["violation"],
          file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/core-boundaries.js",
        },
      ],
    });
  });
});

