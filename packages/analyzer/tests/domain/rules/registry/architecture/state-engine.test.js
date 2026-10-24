import { describe, it } from "vitest";
import { stateEngine } from "@/domain/rules/registry/architecture/state-engine.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-028 state contract metadata", () => {
  it("registers the shipped executor with deterministic, scoped diagnostics", () => {
    expectRegistryRule(stateEngine, {
      code: "ARCH-028", provider: "repoatlas", certainty: "deterministic", defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/state-engine", file: "src/infrastructure/eslint/rules/architecture/state-engine.js" }],
    });
  });
});
