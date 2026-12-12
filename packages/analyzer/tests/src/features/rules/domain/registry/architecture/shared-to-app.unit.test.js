import { describe, it } from "vitest";

import { sharedToApp } from "#src/features/rules/domain/registry/architecture/shared-to-app.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-020 sharedToApp", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(sharedToApp, {
      code: "BOUNDARY-020",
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
