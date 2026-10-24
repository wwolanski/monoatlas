import { describe, it } from "vitest";

import { packageLayerDependency } from "@/domain/rules/registry/architecture/package-layer-dependency.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-023 packageLayerDependency", () => {
  it("keeps the registry and executor contract", () => {
    expectRegistryRule(packageLayerDependency, {
      code: "ARCH-023",
      provider: "repoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/package-layer-boundaries", file: "src/infrastructure/eslint/rules/architecture/package-boundaries.js" }],
    });
  });
});
