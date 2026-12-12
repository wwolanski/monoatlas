import { describe, it } from "vitest";

import { domainToUi } from "#src/features/rules/domain/registry/architecture/domain-to-ui.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-003 domainToUi", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(domainToUi, {
      code: "BOUNDARY-003",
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

