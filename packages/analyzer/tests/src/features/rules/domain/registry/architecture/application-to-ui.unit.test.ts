import { describe, it } from "vitest";

import { applicationToUi } from "#src/features/rules/domain/registry/architecture/application-to-ui.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-005 applicationToUi", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(applicationToUi, {
      code: "BOUNDARY-005",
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

