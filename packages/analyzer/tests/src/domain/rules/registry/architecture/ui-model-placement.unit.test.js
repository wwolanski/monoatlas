import { describe, it } from "vitest";

import { uiModelPlacement } from "#src/domain/rules/registry/architecture/ui-model-placement.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("PLACEMENT-002 presentation model placement", () => {
  it("publishes the selected placement contract without claiming semantic classification", () => {
    expectRegistryRule(uiModelPlacement, {
      code: "PLACEMENT-002", provider: "repoatlas", certainty: "static-approximation", defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/ui-model-placement", file: "src/infrastructure/eslint/rules/architecture/ui-model-placement.js" }],
    });
  });
});
