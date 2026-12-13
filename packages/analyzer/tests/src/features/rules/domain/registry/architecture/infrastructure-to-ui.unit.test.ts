import { describe, it } from "vitest";

import { infrastructureToUi } from "#src/features/rules/domain/registry/architecture/infrastructure-to-ui.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-009 infrastructureToUi", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(infrastructureToUi, {
      code: "BOUNDARY-009",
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

