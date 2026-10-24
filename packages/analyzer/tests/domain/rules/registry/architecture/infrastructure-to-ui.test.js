import { describe, it } from "vitest";

import { infrastructureToUi } from "@/domain/rules/registry/architecture/infrastructure-to-ui.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-010 infrastructureToUi", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(infrastructureToUi, {
      code: "ARCH-010",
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

