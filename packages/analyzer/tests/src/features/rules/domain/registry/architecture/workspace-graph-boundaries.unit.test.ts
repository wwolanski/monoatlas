import { describe, expect, it } from "vitest";

import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("workspace graph package and application boundary rules", () => {
  it("retains BOUNDARY-017/018 executor identities and declares graph evidence", () => {
    for (const [ruleId, legacyRule] of [["BOUNDARY-017", "local/no-private-package-imports"], ["BOUNDARY-018", "local/allowed-package-dependencies"]]) {
      const inspection = inspectRule(lintMessageRegistry, ruleId);
      expect(inspection.rule.executors).toEqual(expect.arrayContaining([
        expect.objectContaining({ rule: legacyRule }),
        expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "workspace-graph" }),
      ]));
      expect(inspection.configuration.architecture).toMatchObject({ status: "unmapped", effects: [] });
      expect(inspection.configuration.inputs).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: "workspaceGraph.edges[]", role: "dependency-edge" }),
      ]));
    }
  });

  it("registers application and package ownership boundaries as separate atomic rules", () => {
    for (const [ruleId, capability] of [
      ["BOUNDARY-043", "architecture.workspace.application-dependencies"],
      ["BOUNDARY-044", "architecture.workspace.package-application-dependencies"],
    ]) {
      const inspection = inspectRule(lintMessageRegistry, ruleId);
      expect(inspection.rule).toMatchObject({ id: ruleId, capability, certainty: "static-approximation" });
      expect(inspection.configuration.architecture).toMatchObject({ status: "unmapped", effects: [] });
      expect(inspection.configuration.inputs).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: "workspaceGraph.edges[]", role: "dependency-edge" }),
        expect.objectContaining({ path: "workspaceGraph.nodes[].owner", role: "workspace-owner" }),
      ]));
      expect(inspection.rule.executors).toEqual(expect.arrayContaining([
        expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "workspace-graph" }),
      ]));
    }
  });
});
