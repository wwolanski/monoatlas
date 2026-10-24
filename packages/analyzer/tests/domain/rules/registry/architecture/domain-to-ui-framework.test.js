import { describe, it } from "vitest";

import { domainToUiFramework } from "@/domain/rules/registry/architecture/domain-to-ui-framework.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-012 domainToUiFramework", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(domainToUiFramework, {
      code: "ARCH-012",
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

