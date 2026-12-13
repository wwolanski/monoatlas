import { describe, it } from "vitest";

import { singleConsumerType } from "#src/features/rules/domain/registry/type-rules/single-consumer-type.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("TYPE-004 singleConsumerType", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(singleConsumerType, {
      code: "TYPE-004",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "repository-check",
          rule: "type-locality",
          file: "src/features/repository/infrastructure/adapters/out/type-locality.mjs",
        },
      ],
    });
  });
});

