import { describe, it } from "vitest";

import { noFloatingPromises } from "#src/features/rules/domain/registry/typescript/no-floating-promises.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("TYPESCRIPT-001 noFloatingPromises", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(noFloatingPromises, {
      code: "TYPESCRIPT-001",
      provider: "typescript-eslint",
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [
        {
          provider: "typescript-eslint",
          integration: "eslint-plugin",
          rule: "@typescript-eslint/no-floating-promises",
        },
      ],
    });
  });
});

