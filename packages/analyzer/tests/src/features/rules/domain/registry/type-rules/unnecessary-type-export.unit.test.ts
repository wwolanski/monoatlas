import { describe, it } from "vitest";

import { unnecessaryTypeExport } from "#src/features/rules/domain/registry/type-rules/unnecessary-type-export.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("TYPE-003 unnecessaryTypeExport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(unnecessaryTypeExport, {
      code: "TYPE-003",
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

