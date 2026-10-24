import { describe, it } from "vitest";

import { domainToStateFramework } from "@/domain/rules/registry/architecture/domain-to-state-framework.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-016 domainToStateFramework", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(domainToStateFramework, {
      code: "ARCH-016",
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

