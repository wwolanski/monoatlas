import { describe, it } from "vitest";

import { sharedToFeature } from "#src/domain/rules/registry/architecture/shared-to-feature.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-019 sharedToFeature", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(sharedToFeature, {
      code: "BOUNDARY-019",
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
