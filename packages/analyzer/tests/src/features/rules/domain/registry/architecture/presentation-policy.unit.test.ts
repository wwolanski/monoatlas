import { describe, expect, it } from "vitest";

import { presentationPolicyMessages } from "#src/features/rules/domain/registry/architecture/presentation-policy.js";

describe("UI presentation rule contracts", () => {
  it("registers independent behavior, signal and preference obligations", () => {
    for (const [ruleId, effect, executor] of [
      ["STYLE-009", "style-behavioral-selectors", "monoatlas-presentation/behavioral-selectors"],
      ["BOUNDARY-074", "presentation-signals", "monoatlas-presentation/raw-signals"],
      ["BOUNDARY-075", "host-preference-keys", "monoatlas-presentation/host-preference-keys"],
    ]) {
      const definition = Object.values(presentationPolicyMessages).find(({ code }) => code === ruleId);
      expect(definition).toMatchObject({
        code: ruleId, kind: "rule", defaultSeverity: "error",
        configuration: { architecture: { status: "declared", effects: [effect] } },
        executors: [{ provider: "oxlint", integration: "native", rule: executor }],
      });
    }
  });
});
