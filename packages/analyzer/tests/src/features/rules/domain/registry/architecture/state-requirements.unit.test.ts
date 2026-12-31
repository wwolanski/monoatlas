import { describe, expect, it } from "vitest";

import { stateAccessRules, stateRequirementMessages } from "#src/features/rules/domain/registry/architecture/state-requirements.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

const successors = [
  "BOUNDARY-026", "STATE-001", "STATE-002", "STATE-003", "STATE-004", "STATE-005",
  "BOUNDARY-027", "BOUNDARY-028", "BOUNDARY-029", "BOUNDARY-030", "STATE-006",
  "BOUNDARY-032", "STATE-007", "STATE-008", "STATE-009", "STATE-010", "STATE-011", "STATE-012", "STATE-013", "STATE-022",
];

describe("atomic state requirement registry", () => {
  it("registers each M1 successor once with a fixed, actionable description", () => {
    expect(Object.keys(stateRequirementMessages).sort()).toEqual([...successors].sort());
    for (const id of successors) {
      const rule = stateRequirementMessages[id];
      expect(rule.code).toBe(id);
      expect(rule.summary.trim()).not.toBe("");
      expect(rule.reason.trim()).not.toBe("");
      expect(rule.fix.trim()).not.toMatch(/select (?:a|the) .* policy/i);
      expect(lintMessageRegistry.architecture[id]).toBeDefined();
    }
    expect(lintMessageRegistry.architecture["ARCH-028"]).toBeUndefined();
    expect(lintMessageRegistry.architecture["ARCH-030"]).toBeUndefined();
    expect(lintMessageRegistry.architecture["ARCH-032"]).toBeUndefined();
  });

  it("keeps access checks individually addressable by their public requirement IDs", () => {
    expect(Object.fromEntries(Object.entries(stateAccessRules).map(([key, rule]) => [key, rule.code]))).toEqual({
      owner: "STATE-006", reverse: "BOUNDARY-032", binding: "STATE-007",
      runtime: "STATE-008", write: "STATE-009", selector: "STATE-010", directSelector: "STATE-022",
    });
  });

  it("does not activate remote-cache ownership rules for workflow state", () => {
    const remoteCache = stateRequirementMessages["BOUNDARY-027"];
    expect(remoteCache.configuration.architecture.effects).toEqual(expect.arrayContaining([
      "client-state-engine", "ui-state-engine", "global-state-engine",
    ]));
    expect(remoteCache.configuration.architecture.effects).not.toContain("workflow-state-engine");
    expect(remoteCache.configuration.inputs.map(({ path }) => path))
      .not.toContain("architecture.features.<feature>.decisions.workflow-engine");
    expect(stateRequirementMessages["STATE-003"].summary)
      .toBe("State and workflow definitions and actions must not use UI subscription APIs.");
  });
});
