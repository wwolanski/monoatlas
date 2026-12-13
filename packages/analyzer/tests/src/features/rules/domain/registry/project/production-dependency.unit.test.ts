import { describe, expect, it } from "vitest";

import { inspectRule, validateRuleRegistry } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("DEPS-015 productionDependency", () => {
  it("registers an inspectable fixed workspace contract with graph evidence", () => {
    validateRuleRegistry(lintMessageRegistry);
    const inspection = inspectRule(lintMessageRegistry, "DEPS-015");
    expect(inspection.rule).toMatchObject({
      id: "DEPS-015",
      certainty: "static-approximation",
      capability: "project.dependencies.production-manifest",
    });
    expect(inspection.configuration.architecture).toMatchObject({ status: "unmapped", effects: [] });
    expect(inspection.configuration.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "workspaceGraph.edges[]", role: "dependency-edge" }),
      expect.objectContaining({ path: "workspaceGraph.nodes[].owner", role: "workspace-owner" }),
      expect.objectContaining({ path: "workspaceGraph.nodes[].manifest", role: "workspace-manifest" }),
    ]));
    expect(inspection.rule.executors).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "workspace-graph" }),
    ]));
  });

  it("preserves DEPS-003 Knip while adding the native graph executor", () => {
    const inspection = inspectRule(lintMessageRegistry, "DEPS-003");
    expect(inspection.rule.executors).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: "knip", integration: "cli", rule: "unlisted" }),
      expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "workspace-graph" }),
    ]));
    expect(inspection.configuration.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "workspaceGraph.edges[]", role: "dependency-edge" }),
    ]));
  });

  it("preserves Knip and declares native runtime-cycle scope for DEPS-005", () => {
    const inspection = inspectRule(lintMessageRegistry, "DEPS-005");
    expect(inspection.rule.executors).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: "knip", integration: "cli", rule: "cycles" }),
      expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "workspace-graph" }),
    ]));
    expect(inspection.configuration.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "workspaceGraph.edges[]", role: "dependency-edge",
        description: expect.stringContaining("source edges are grouped by host") }),
    ]));
    expect(inspection.configuration.defaults.severity).toBe("warning");
  });
});
