import { describe, it } from "vitest";

import { forbiddenPackageDependency } from "@/domain/rules/registry/architecture/forbidden-package-dependency.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-022 forbiddenPackageDependency", () => {
  it("keeps the registry and executor contract", () => {
    expectRegistryRule(forbiddenPackageDependency, {
      code: "ARCH-022",
      provider: "repoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/allowed-package-dependencies", file: "src/infrastructure/eslint/rules/architecture/package-boundaries.js" }],
    });
  });
});
