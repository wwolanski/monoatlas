import { describe, it } from "vitest";
import { stateAccess } from "@/domain/rules/registry/architecture/state-access.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-030 state contract metadata", () => {
  it("registers the shipped executor with deterministic, scoped diagnostics", () => {
    expectRegistryRule(stateAccess, {
      code: "ARCH-030", provider: "repoatlas", certainty: "deterministic", defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/state-access", file: "src/infrastructure/eslint/rules/architecture/state-access.js" }],
    });
  });
});
