import { describe, it } from "vitest";

import { zustandMessages } from "#src/features/rules/domain/registry/zustand/index.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("Zustand subscription messages", () => {
  it("registers selected state subscriptions", () => {
    expectRegistryRule(zustandMessages.zustandSelected, {
      code: "ZUSTAND-001", provider: "monoatlas", certainty: "static-approximation", defaultSeverity: "error",
      executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/zustand-selected", file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/zustand-selected.js" }],
    });
  });

  it("registers stable selector outputs", () => {
    expectRegistryRule(zustandMessages.zustandStableSelector, {
      code: "ZUSTAND-002", provider: "monoatlas", certainty: "static-approximation", defaultSeverity: "error",
      executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/zustand-stable-selector", file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/zustand-stable-selector.js" }],
    });
  });

  it("registers atomic subscription checks", () => {
    expectRegistryRule(zustandMessages.zustandAtomicSelector, {
      code: "ZUSTAND-003", provider: "monoatlas", certainty: "static-approximation", defaultSeverity: "error",
      executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/zustand-atomic-selector", file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/zustand-atomic-selector.js" }],
    });
  });
});
