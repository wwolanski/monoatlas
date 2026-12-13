import { describe, it } from "vitest";

import { productionToTests } from "#src/features/rules/domain/registry/architecture/production-to-tests.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-010 productionToTests", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(productionToTests, {
      code: "BOUNDARY-010",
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

