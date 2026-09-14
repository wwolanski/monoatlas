import { describe, it } from "vitest";

import { doubleAssertion } from "@/registry/typescript/double-assertion.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("TYPE-005 doubleAssertion", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(doubleAssertion, {
      code: "TYPE-005",
      provider: "eslint",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "eslint",
          integration: "core-rule",
          rule: "no-restricted-syntax",
          file: "src/config/create-config.js",
        },
      ],
    });
  });
});

