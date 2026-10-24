import { describe, it } from "vitest";

import { sharedToApp } from "@/domain/rules/registry/architecture/shared-to-app.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-025 sharedToApp", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(sharedToApp, {
      code: "ARCH-025",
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
