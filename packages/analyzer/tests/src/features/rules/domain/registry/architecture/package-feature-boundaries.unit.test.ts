import { expect, it } from "vitest";

import { materializeRepositoryConfig, packageFeatureRuleIds, packageLayerDefaults } from "#src/features/architecture/index.js";
import { publicGetRepositoryModelReference as getRepositoryModelReference, inspectRepositoryModelPath } from "#src/features/architecture/inspection.js";
import { resolveRuleApplications } from "#src/features/rules/composition/rule-applications.js";
import { packageFeatureMessages } from "#src/features/rules/domain/registry/architecture/package-feature-boundaries.js";
import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

it("projects feature rules only for selected packages and retains their independent controls", () => {
  const definitions = Object.values(packageFeatureMessages);
  expect(definitions.map(item => item.code).sort()).toEqual([...packageFeatureRuleIds].sort());
  for (const { code, subject } of definitions) {
    const inspection = inspectRule(lintMessageRegistry, code);
    expect(inspection.rule).toMatchObject({ id: code, subject, executors: [
      expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "workspace-graph" }),
    ] });
    expect(inspection.configuration.inputs).toContainEqual(expect.objectContaining({
      path: subject === "dependency-edge" ? "workspaceGraph.edges[]" : "workspaceGraph.featureFiles[]",
    }));
  }
  expect(resolveRuleApplications().applications.some(item => packageFeatureRuleIds.includes(item.ruleId))).toBe(false);
  const base = materializeRepositoryConfig();
  const config = {
    ...base,
    tooling: { ...base.tooling, rules: { "BOUNDARY-070": false } },
    workspaces: { shop: { root: "shop", manifest: "shop/package.json" } },
    packages: { shop: { name: "@example/shop", workspaceId: "shop", capabilities: ["node"], policy: {
      enabled: true, layout: "feature-layered", layers: packageLayerDefaults(true),
      sourceEntrypoints: ["src/index.ts"], allowedDependencies: null, typeLocality: false,
      enforcePublicImports: true, features: { orders: { portsAndAdapters: false, portsAndAdaptersLayout: null } },
    } } },
  };
  const applications = getRepositoryModelReference(config).packages[0].ruleApplications;
  expect(applications.filter(item => packageFeatureRuleIds.includes(item.ruleId))).toHaveLength(packageFeatureRuleIds.length);
  const inspected = inspectRepositoryModelPath(config, "shop/src/features/orders/domain/order.ts");
  expect(inspected.ruleApplications.find(item => item.ruleId === "BOUNDARY-070")).toMatchObject({
    applicability: "applicable", repositoryOwner: { kind: "package", packageId: "shop" },
    controls: { enabled: false }, execution: { status: "not-run" },
  });
});
