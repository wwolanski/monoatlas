import { describe, it } from "vitest";

import { domainToUi } from "#src/domain/rules/registry/architecture/domain-to-ui.js";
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
          file: "src/infrastructure/eslint/create-config.js",
        },
      ],
    });
  });
});

