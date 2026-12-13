import { describe, it } from "vitest";

import { uiModelPlacement } from "#src/features/rules/domain/registry/architecture/ui-model-placement.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("PLACEMENT-002 presentation model placement", () => {
  it("publishes the selected placement contract without claiming semantic classification", () => {
    expectRegistryRule(uiModelPlacement, {
      code: "PLACEMENT-002", provider: "monoatlas", certainty: "static-approximation", defaultSeverity: "error",
      executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/ui-model-placement", file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-model-placement.js" }],
    });
  });
});
