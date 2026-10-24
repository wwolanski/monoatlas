import { describe, it } from "vitest";

import { publicApiExportAlias } from "@/domain/rules/registry/architecture/public-api-export-alias.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-018 publicApiExportAlias", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(publicApiExportAlias, {
      code: "ARCH-018",
      provider: "repoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "repoatlas",
          integration: "custom-eslint-rule",
          rule: "local/no-public-api-export-alias",
          file: "src/infrastructure/eslint/rules/architecture/no-public-api-export-alias.js",
        },
      ],
    });
  });
});

