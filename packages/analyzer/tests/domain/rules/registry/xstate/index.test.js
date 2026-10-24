import { describe, expect, it } from "vitest";
import { xstateMessages } from "@/domain/rules/registry/xstate/index.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

const expected = [
  ["XSTATE-001", "initialState", "initial-state"],
  ["XSTATE-002", "transitionTarget", "transition-target"],
  ["XSTATE-003", "uniqueStateId", "unique-state-id"],
  ["XSTATE-004", "validStateConfig", "valid-state-config"],
  ["XSTATE-005", "synchronousGuard", "synchronous-guard"],
  ["XSTATE-006", "v5Config", "v5-config"],
  ["XSTATE-007", "noDiscardedAction", "no-discarded-action"],
  ["XSTATE-008", "noEventlessLoop", "no-eventless-loop"],
];

describe("XState rule catalog", () => {
  it.each(expected)("publishes %s with a local executor and actionable guidance", (code, name, rule) => {
    const definition = xstateMessages[name];
    expectRegistryRule(definition, {
      code, provider: "repoatlas", certainty: "static-approximation", defaultSeverity: "error",
      executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: `repoatlas-xstate/${rule}`, file: "src/infrastructure/eslint/rules/xstate/index.js" }],
    });
    expect(definition.fix.length).toBeGreaterThan(30);
    expect(definition.reason.length).toBeGreaterThan(30);
    expect(definition.tags).toContain("workflow");
    expect(definition.details.join(" ")).toContain("Dynamic configuration");
  });
});
