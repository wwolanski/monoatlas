import { describe, it } from "vitest";

import { publicApiWildcardExport } from "#src/domain/rules/registry/architecture/public-api-wildcard-export.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("API-003 publicApiWildcardExport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(publicApiWildcardExport, {
      code: "API-003",
      provider: "repoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "repoatlas",
          integration: "custom-eslint-rule",
          rule: "local/no-public-api-wildcard-export",
          file: "src/infrastructure/eslint/rules/architecture/no-public-api-wildcard-export.js",
        },
      ],
    });
  });
});

