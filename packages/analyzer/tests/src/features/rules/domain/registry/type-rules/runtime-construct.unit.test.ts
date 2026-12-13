import { describe, it } from "vitest";

import { runtimeConstruct } from "#src/features/rules/domain/registry/type-rules/runtime-construct.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("TYPE-002 runtimeConstruct", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(runtimeConstruct, {
      code: "TYPE-002",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "local/type-files-only",
          file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/types/type-files-only.js",
        },
      ],
    });
  });
});

