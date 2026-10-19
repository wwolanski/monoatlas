import { describe, it } from "vitest";

import { productionToTests } from "@/registry/architecture/production-to-tests.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-011 productionToTests", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(productionToTests, {
      code: "ARCH-011",
      provider: "eslint-plugin-boundaries",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "eslint-plugin-boundaries",
          integration: "eslint-plugin",
          rule: "boundaries/dependencies",
          file: "src/config/create-config.js",
        },
      ],
    });
  });
});

