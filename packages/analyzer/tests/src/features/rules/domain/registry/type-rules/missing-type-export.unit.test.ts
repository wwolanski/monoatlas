import { describe, it } from "vitest";

import { missingTypeExport } from "#src/features/rules/domain/registry/type-rules/missing-type-export.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("TYPE-007 missingTypeExport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(missingTypeExport, {
      code: "TYPE-007",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "local/type-file-requires-export",
          file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/types/type-file-requires-export.js",
        },
      ],
    });
  });
});

