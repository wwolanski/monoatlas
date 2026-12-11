import { describe, it } from "vitest";

import { internalReExport } from "#src/domain/rules/registry/architecture/internal-re-export.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("API-005 internalReExport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(internalReExport, {
      code: "API-005",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "local/no-internal-reexports",
          file: "src/infrastructure/eslint/rules/architecture/no-internal-reexports.js",
        },
      ],
    });
  });
});

