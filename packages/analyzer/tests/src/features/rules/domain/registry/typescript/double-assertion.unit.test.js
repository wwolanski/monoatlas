import { describe, it } from "vitest";

import { doubleAssertion } from "#src/features/rules/domain/registry/typescript/double-assertion.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("TYPESCRIPT-003 doubleAssertion", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(doubleAssertion, {
      code: "TYPESCRIPT-003",
      provider: "eslint",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "eslint",
          integration: "core-rule",
          rule: "no-restricted-syntax",
          file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
        },
      ],
    });
  });
});
