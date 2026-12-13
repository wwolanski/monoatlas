import { describe, it } from "vitest";

import { passThrough } from "#src/features/rules/domain/registry/architecture/pass-through.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("API-002 passThrough", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(passThrough, {
      code: "API-002",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "local/no-pass-through-public-api",
          file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-pass-through-public-api.js",
        },
      ],
    });
  });
});

