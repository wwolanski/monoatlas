import { describe, it } from "vitest";

import { crossModuleDeepImport } from "#src/features/rules/domain/registry/architecture/cross-module-deep-import.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-007 crossModuleDeepImport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(crossModuleDeepImport, {
      code: "BOUNDARY-007",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "local/public-entrypoint-only",
          file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/public-entrypoint-only.js",
        },
      ],
    });
  });
});
