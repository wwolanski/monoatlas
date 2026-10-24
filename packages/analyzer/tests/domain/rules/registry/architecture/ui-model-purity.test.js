import { describe, it } from "vitest";
import { uiModelPurity } from "@/domain/rules/registry/architecture/ui-model-purity.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-033 presentation model purity", () => {
  it("publishes the runtime import check without claiming complete purity", () => {
    expectRegistryRule(uiModelPurity, {
      code: "ARCH-033", provider: "repoatlas", certainty: "static-approximation", defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/ui-model-purity", file: "src/infrastructure/eslint/rules/architecture/ui-model-purity.js" }],
    });
  });
});
