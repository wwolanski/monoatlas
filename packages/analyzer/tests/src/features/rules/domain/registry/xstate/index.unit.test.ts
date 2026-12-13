import { describe, expect, it } from "vitest";

import { xstateMessages } from "#src/features/rules/domain/registry/xstate/index.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

const expected: [string, keyof typeof xstateMessages, string, string[]?][] = [
  ["XSTATE-001", "initialState", "initial-state"],
  ["XSTATE-002", "transitionTarget", "transition-target"],
  ["XSTATE-003", "uniqueStateId", "unique-state-id"],
  ["XSTATE-005", "synchronousGuard", "synchronous-guard"],
  ["XSTATE-007", "noDiscardedAction", "no-discarded-action"],
  ["XSTATE-008", "noEventlessLoop", "no-eventless-loop"],
  ["XSTATE-009", "finalStateTransitions", "valid-state-config", ["XSTATE-009::final"]],
  ["XSTATE-010", "completionHandlerOwner", "valid-state-config", ["XSTATE-010::onDone"]],
  ["XSTATE-011", "actionOrderFlags", "v5-config", ["XSTATE-011::obsolete.predictableActionArguments", "XSTATE-011::obsolete.preserveActionOrder"]],
  ["XSTATE-012", "transitionGuardField", "v5-config", ["XSTATE-012::obsolete.cond"]],
  ["XSTATE-013", "transitionReentryField", "v5-config", ["XSTATE-013::obsolete.internal"]],
  ["XSTATE-014", "eventlessTransitionField", "v5-config", ["XSTATE-014::eventless"]],
  ["XSTATE-015", "actorEventForwarding", "v5-config", ["XSTATE-015::obsolete.autoForward"]],
];

describe("XState rule catalog", () => {
  it.each(expected)("publishes %s with a local executor and actionable guidance", (code, name, rule, messageIds) => {
    const definition = xstateMessages[name];
    expectRegistryRule(definition, {
      code, provider: "monoatlas", certainty: "static-approximation", defaultSeverity: "error",
      executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: `monoatlas-xstate/${rule}`, ...(messageIds ? { messageIds } : {}), file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/xstate/index.js" }],
    });
    expect(definition.fix.length).toBeGreaterThan(30);
    expect(definition.reason.length).toBeGreaterThan(30);
    expect(definition.tags).toContain("workflow");
    expect(definition.details.join(" ")).toContain("Dynamic configuration");
  });
});
