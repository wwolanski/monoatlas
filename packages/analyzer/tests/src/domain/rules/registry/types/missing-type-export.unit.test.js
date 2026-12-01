import { describe, it } from "vitest";

import { missingTypeExport } from "#src/domain/rules/registry/types/missing-type-export.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("TYPE-007 missingTypeExport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(missingTypeExport, {
      code: "TYPE-007",
      provider: "repoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "repoatlas",
          integration: "custom-eslint-rule",
          rule: "local/type-file-requires-export",
          file: "src/infrastructure/eslint/rules/types/type-file-requires-export.js",
        },
      ],
    });
  });
});

