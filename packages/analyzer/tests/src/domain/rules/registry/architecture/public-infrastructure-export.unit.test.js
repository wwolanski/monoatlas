import { describe, it } from "vitest";

import { publicInfrastructureExport } from "#src/domain/rules/registry/architecture/public-infrastructure-export.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("API-001 publicInfrastructureExport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(publicInfrastructureExport, {
      code: "API-001",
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

