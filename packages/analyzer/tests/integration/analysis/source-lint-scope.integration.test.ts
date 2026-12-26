/*
 * @scenario-id monoatlas-source-lint-owner-scope
 * @targets package:analyzer
 * @scenario Resolve the same module name in several owners with different layer and adapter decisions.
 * @flow Join the production inventory to resolved owner applications and inspect the resulting file plan.
 * @expect Only recognized layers, active adapters and production files are selected.
 */
import { expect, it } from "vitest";

import { sourceLintInputs } from "#src/features/analysis/composition/source-lint-inputs.js";
import { packageLayerDefaults, resolveRepositoryModel } from "#src/features/architecture/index.js";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

it("keeps bootstrap, flat packages, declarations and test files outside their respective policies", () => {
  const config = repositoryModelConfig();
  const pkg = config.packages.domain;
  pkg.policy = { ...pkg.policy, layout: "feature-layered", layers: packageLayerDefaults(true),
    features: { orders: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" } } };
  config.packages.contracts.policy.layout = "flat";
  const model = resolveRepositoryModel(config);
  const select = (workspaceId: string, path: string, flags = {}) => {
    const input = sourceLintInputs(model, [{ workspaceId, path, ...flags }]);
    return (input.byFile[path] ?? []).map(index => input.applications[index].ruleId);
  };
  const client = "apps/admin/src/features/orders";
  const domain = "packages/domain/src/features/orders";
  const server = "services/api/src/modules/orders";
  expect(select("admin", client + "/ui/Form.tsx")).toContain("REACT-040");
  expect(select("admin", client + "/ui/Form.js")).toContain("REACT-040");
  expect(select("admin", client + "/ui/Form.mjs")).toContain("REACT-040");
  expect(select("admin", client + "/ui/Form.cjs")).not.toContain("REACT-040");
  expect(select("admin", client + "/ui/Form.ts")).not.toContain("REACT-040");
  expect(select("api", server + "/ui/Form.tsx")).not.toContain("REACT-040");
  expect(select("domain", domain + "/ui/Form.tsx")).not.toContain("REACT-040");
  expect(select("admin", client + "/domain/init.ts")).toContain("BOUNDARY-076");
  expect(select("admin", "apps/admin/src/app/main.tsx")).not.toContain("BOUNDARY-076");
  expect(select("admin", "apps/admin/src/app/main.css")).toEqual([]);
  expect(select("api", server + "/application/init.ts")).toContain("BOUNDARY-076");
  expect(select("domain", domain + "/domain/init.ts")).toContain("BOUNDARY-076");
  expect(select("contracts", "packages/contracts/src/domain/init.ts")).not.toContain("BOUNDARY-076");
  expect(select("domain", domain + "/infrastructure/adapters/in/order-adapter.ts")).toContain("TYPESCRIPT-011");
  expect(select("domain", domain + "/infrastructure/adapters/out/order-adapter.ts")).toContain("TYPESCRIPT-011");
  expect(select("domain", domain + "/infrastructure/adapters/order-adapter.ts")).not.toContain("TYPESCRIPT-011");
  expect(select("api", server + "/infrastructure/adapters/order-adapter.ts")).toContain("TYPESCRIPT-011");
  expect(select("admin", client + "/infrastructure/adapters/order-adapter.ts")).not.toContain("TYPESCRIPT-011");
  expect(select("admin", client + "/testing/order.ts")).toContain("QUALITY-005");
  expect(select("admin", client + "/order.d.mts")).toEqual([]);
  expect(select("admin", client + "/order.ts", { testOnly: true })).toEqual([]);
  expect(select("admin", client + "/order.ts", { toolingConfig: true })).toEqual([]);
  expect(select("admin", domain + "/domain/init.ts")).toEqual([]);
});
