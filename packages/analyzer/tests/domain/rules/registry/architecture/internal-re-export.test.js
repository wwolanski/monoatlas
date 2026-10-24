import { describe, it } from "vitest";

import { internalReExport } from "@/domain/rules/registry/architecture/internal-re-export.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-019 internalReExport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(internalReExport, {
      code: "ARCH-019",
      provider: "repoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "repoatlas",
          integration: "custom-eslint-rule",
          rule: "local/no-internal-reexports",
          file: "src/infrastructure/eslint/rules/architecture/no-internal-reexports.js",
        },
      ],
    });
  });
});

