import { describe, it } from "vitest";

import { sharedToFeature } from "@/domain/rules/registry/architecture/shared-to-feature.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-024 sharedToFeature", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(sharedToFeature, {
      code: "ARCH-024",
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
