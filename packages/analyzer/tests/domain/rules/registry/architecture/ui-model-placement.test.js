import { describe, it } from "vitest";
import { uiModelPlacement } from "@/domain/rules/registry/architecture/ui-model-placement.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-034 presentation model placement", () => {
  it("publishes the selected placement contract without claiming semantic classification", () => {
    expectRegistryRule(uiModelPlacement, {
      code: "ARCH-034", provider: "repoatlas", certainty: "static-approximation", defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/ui-model-placement", file: "src/infrastructure/eslint/rules/architecture/ui-model-placement.js" }],
    });
  });
});
