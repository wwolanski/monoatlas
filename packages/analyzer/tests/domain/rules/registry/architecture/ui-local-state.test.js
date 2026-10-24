import { describe, it } from "vitest";
import { uiLocalState } from "@/domain/rules/registry/architecture/ui-local-state.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-032 UI local state policy", () => {
  it("publishes its executor and explicit static analysis limits", () => {
    expectRegistryRule(uiLocalState, {
      code: "ARCH-032", provider: "repoatlas", certainty: "static-approximation", defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/ui-local-state", file: "src/infrastructure/eslint/rules/architecture/ui-local-state.js" }],
    });
  });
});
