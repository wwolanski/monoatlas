import { describe, it } from "vitest";

import { selfPublicEntrypointImport } from "@/domain/rules/registry/architecture/self-public-entrypoint-import.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-020 selfPublicEntrypointImport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(selfPublicEntrypointImport, {
      code: "ARCH-020",
      provider: "repoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "repoatlas",
          integration: "custom-eslint-rule",
          rule: "local/no-self-public-entrypoint-import",
          file: "src/infrastructure/eslint/rules/architecture/no-self-public-entrypoint-import.js",
        },
      ],
    });
  });
});
