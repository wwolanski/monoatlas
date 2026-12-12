import { describe, expect, it } from "vitest";

import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("DEPS-016 published declaration dependencies", () => {
  it("requires each external public type dependency in a consumer-installed manifest section", () => {
    const inspection = inspectRule(lintMessageRegistry, "DEPS-016");
    expect(inspection.rule).toMatchObject({
      id: "DEPS-016",
      kind: "rule",
      subject: "dependency-edge",
      summary: "Published public declarations must declare external type dependencies for consumers.",
      certainty: "static-approximation",
    });
    expect(inspection.rule.reason).toContain("consumer dependency contract");
    expect(inspection.rule.fix).toContain("dependencies, peerDependencies, or optionalDependencies");
    expect(inspection.rule.details.join(" ")).toContain("Type-only dependencies satisfy this requirement");
    expect(inspection.rule.executors).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "workspace-graph", file: "src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js" }),
    ]));
    expect(inspection.configuration.architecture).toMatchObject({ status: "unmapped", effects: [] });
    expect(inspection.configuration.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "repositoryModel.packages[].contract.distribution", role: "distribution-contract" }),
      expect.objectContaining({ path: "package.json#exports", role: "public-api" }),
      expect.objectContaining({ path: "workspaceGraph.edges[]", role: "dependency-edge" }),
    ]));
  });

  it("retains distinct IDs and summaries for declaration and runtime dependency obligations", () => {
    const published = inspectRule(lintMessageRegistry, "DEPS-016").rule;
    const production = inspectRule(lintMessageRegistry, "DEPS-015").rule;
    expect(published.id).not.toBe(production.id);
    expect(published.summary).not.toBe(production.summary);
  });
});
