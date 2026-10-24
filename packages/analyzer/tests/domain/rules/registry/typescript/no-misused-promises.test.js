import { describe, it } from "vitest";

import { noMisusedPromises } from "@/domain/rules/registry/typescript/no-misused-promises.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("TYPESCRIPT-002 noMisusedPromises", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(noMisusedPromises, {
      code: "TYPESCRIPT-002",
      provider: "typescript-eslint",
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [
        {
          provider: "typescript-eslint",
          integration: "eslint-plugin",
          rule: "@typescript-eslint/no-misused-promises",
        },
      ],
    });
  });
});

