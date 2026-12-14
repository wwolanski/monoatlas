import { describe, it } from "vitest";

import { internalImportAlias } from "#src/features/rules/domain/registry/architecture/internal-import-alias.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("API-023 internalImportAlias", () => {
  it("keeps the stable identity and executor contract", () => {
    expectRegistryRule(internalImportAlias, {
      code: "API-023",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{
        provider: "monoatlas",
        integration: "custom-eslint-rule",
        rule: "local/no-internal-import-aliases",
        file: "src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-import-aliases.js",
      }],
    });
  });
});
