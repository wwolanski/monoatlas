import { describe, expect, it } from "vitest";

import { collectRuleDefinitions, inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

const nativeWorkspaceExecutor = { provider: "monoatlas", integration: "native", rule: "workspace-graph" };

describe("package contract boundary requirements", () => {
  it.each([
    ["BOUNDARY-045", "dependency-edge", "A browser value graph must not reach a Node-only package entry or Node builtin.", "value-dependency-graph"],
    ["BOUNDARY-046", "dependency-edge", "A production runtime graph must not reach a tooling-only package entry.", "value-dependency-graph"],
    ["API-007", "export-declaration", "Public contracts packages must not expose recognized framework or ORM types.", "type-dependency-graph"],
  ])("keeps %s independently registered with fixed scope and executor", (code, subject, summary, graphRole) => {
    const inspection = inspectRule(lintMessageRegistry, code);
    expect(inspection.rule).toMatchObject({ id: code, kind: "rule", subject, summary, certainty: "static-approximation" });
    expect(inspection.rule.reason).toBeTruthy();
    expect(inspection.rule.fix).toBeTruthy();
    expect(inspection.rule.executors).toEqual(expect.arrayContaining([expect.objectContaining(nativeWorkspaceExecutor)]));
    expect(inspection.configuration.architecture).toMatchObject({ status: "unmapped", effects: [] });
    expect(inspection.configuration.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "workspaceGraph.edges[]", role: graphRole }),
    ]));
  });

  it("uses separate IDs for browser capability, tooling reachability, and public contract types", () => {
    const codes = ["BOUNDARY-045", "BOUNDARY-046", "API-007"];
    const registryCodes = collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => definition.code);
    expect(codes.every((code) => registryCodes.filter((registered) => registered === code).length === 1)).toBe(true);
    expect(inspectRule(lintMessageRegistry, "BOUNDARY-045").rule.summary).not.toBe(inspectRule(lintMessageRegistry, "BOUNDARY-046").rule.summary);
    expect(inspectRule(lintMessageRegistry, "API-006").rule.summary).not.toBe(inspectRule(lintMessageRegistry, "API-007").rule.summary);
  });

  it("reuses BOUNDARY-010 for observed test-only targets without changing its requirement", () => {
    const inspection = inspectRule(lintMessageRegistry, "BOUNDARY-010");
    expect(inspection.rule.summary).toBe("Production code must not depend on test-only code.");
    expect(inspection.rule.executors).toEqual(expect.arrayContaining([expect.objectContaining(nativeWorkspaceExecutor)]));
    expect(inspection.configuration.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "workspaceGraph.packageContractFacts.testOnlyPaths[]", role: "test-classification" }),
      expect.objectContaining({ path: "workspaceGraph.edges[]", role: "dependency-edge" }),
    ]));
  });
});
