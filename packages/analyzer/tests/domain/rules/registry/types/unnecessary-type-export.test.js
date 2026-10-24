import { describe, it } from "vitest";

import { unnecessaryTypeExport } from "@/domain/rules/registry/types/unnecessary-type-export.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("TYPE-003 unnecessaryTypeExport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(unnecessaryTypeExport, {
      code: "TYPE-003",
      provider: "repoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "repoatlas",
          integration: "repository-check",
          rule: "type-locality",
          file: "src/infrastructure/repository/check-type-locality.mjs",
        },
      ],
    });
  });
});

