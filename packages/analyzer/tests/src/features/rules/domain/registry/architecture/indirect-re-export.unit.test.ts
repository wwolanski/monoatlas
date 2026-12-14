import { describe, it } from "vitest";

import { indirectReExport } from "#src/features/rules/domain/registry/architecture/indirect-re-export.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("API-024 indirectReExport", () => {
  it("keeps the stable identity and executor contract", () => {
    expectRegistryRule(indirectReExport, {
      code: "API-024",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{
        provider: "monoatlas",
        integration: "custom-eslint-rule",
        rule: "local/no-indirect-reexports",
        file: "src/features/analysis/infrastructure/eslint/rules/architecture/no-indirect-reexports.js",
      }],
    });
  });
});
