import { describe, it } from "vitest";

import { publicApiWildcardExport } from "#src/features/rules/domain/registry/architecture/public-api-wildcard-export.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("API-003 publicApiWildcardExport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(publicApiWildcardExport, {
      code: "API-003",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "local/no-public-api-wildcard-export",
          file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-public-api-wildcard-export.js",
        },
      ],
    });
  });
});

