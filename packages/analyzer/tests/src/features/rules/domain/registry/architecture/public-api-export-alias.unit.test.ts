import { describe, it } from "vitest";

import { publicApiExportAlias } from "#src/features/rules/domain/registry/architecture/public-api-export-alias.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("API-004 publicApiExportAlias", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(publicApiExportAlias, {
      code: "API-004",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "local/no-public-api-export-alias",
          file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-public-api-export-alias.js",
        },
      ],
    });
  });
});

