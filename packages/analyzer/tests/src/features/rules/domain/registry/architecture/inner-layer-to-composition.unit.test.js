import { describe, it } from "vitest";

import { innerLayerToComposition } from "#src/features/rules/domain/registry/architecture/inner-layer-to-composition.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-013 innerLayerToComposition", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(innerLayerToComposition, {
      code: "BOUNDARY-013",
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

