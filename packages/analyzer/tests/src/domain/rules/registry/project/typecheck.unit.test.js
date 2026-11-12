import { describe, it } from "vitest";

import { typeCheck } from "@/domain/rules/registry/project/typecheck.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("TYPECHECK-001 typeCheck", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(typeCheck, {
      code: "TYPECHECK-001",
      provider: "typescript",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "typescript",
          integration: "library",
          rule: "tsc",
        },
      ],
    });
  });
});

