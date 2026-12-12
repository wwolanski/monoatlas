import { describe, it } from "vitest";

import { selfPublicEntrypointImport } from "#src/features/rules/domain/registry/architecture/self-public-entrypoint-import.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-016 selfPublicEntrypointImport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(selfPublicEntrypointImport, {
      code: "BOUNDARY-016",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "local/no-self-public-entrypoint-import",
          file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-self-public-entrypoint-import.js",
        },
      ],
    });
  });
});
