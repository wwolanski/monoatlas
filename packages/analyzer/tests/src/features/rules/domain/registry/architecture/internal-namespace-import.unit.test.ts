import { describe, it } from "vitest";

import { internalNamespaceImport } from "#src/features/rules/domain/registry/architecture/internal-namespace-import.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("API-022 internalNamespaceImport", () => {
  it("keeps the stable identity and executor contract", () => {
    expectRegistryRule(internalNamespaceImport, {
      code: "API-022",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{
        provider: "monoatlas",
        integration: "custom-eslint-rule",
        rule: "local/no-internal-namespace-imports",
        file: "src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-namespace-imports.js",
      }],
    });
  });
});
