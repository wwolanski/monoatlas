import { describe, it } from "vitest";
import { stateSelectors } from "@/domain/rules/registry/architecture/state-selectors.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-029 state contract metadata", () => {
  it("registers the shipped executor with deterministic, scoped diagnostics", () => {
    expectRegistryRule(stateSelectors, {
      code: "ARCH-029", provider: "repoatlas", certainty: "deterministic", defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/state-selectors", file: "src/infrastructure/eslint/rules/architecture/state-selectors.js" }],
    });
  });
});
