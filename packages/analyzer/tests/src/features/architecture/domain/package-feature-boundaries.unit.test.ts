import { describe, expect, it } from "vitest";

import { checkWorkspaceGraph } from "#src/features/analysis/infrastructure/checks/workspace-graph.js";
import { packageFeatureRuleIds } from "#src/features/architecture/domain/package-feature-boundaries.js";
import { evaluateWorkspaceGraph } from "#src/features/architecture/domain/workspace-graph.js";
import { getRuleInspection } from "#src/features/rules/index.js";

const prefix = "packages/core/src/units/";
const orders = prefix + "orders/";
const payments = prefix + "payments/";
const client = orders + "logic/client.ts";
const implementation = payments + "logic/pay.ts";
const facade = "packages/core/src/index.ts";
const source = [facade, client, implementation, orders + "index.ts", payments + "index.ts", payments + "browser.ts"];
const features = { orders: {}, payments: { publicEntries: ["browser.ts"] } };
const node = {
  id: "core", root: "packages/core", managed: true, owner: { kind: "package", packageId: "core", workspaceId: "core" },
  packagePolicy: { enabled: true, layout: "feature-layered", features, layers: { application: "src/units/{feature}/logic" },
    sourceEntrypoints: ["src/index.ts"] },
};
const imported = (path: string, sourceTarget: string) => ({
  path, sourceTarget, target: "packages/core/dist/generated.js", status: "resolved", fromWorkspaceId: "core", toWorkspaceId: "core",
  kind: "type", runtime: "erased", line: 2, column: 3,
});
function graph(files = source, edges: ReturnType<typeof imported>[] = []) {
  return { nodes: [node], edges, featureFiles: files.map(path => ({ path, workspaceId: "core" })) };
}

describe("feature-layered package workspace requirements", () => {
  it("allows same-feature definitions, indexes and isolated entries with custom layer paths", () => {
    expect(evaluateWorkspaceGraph(graph(source, [
      imported(client, payments + "index.ts"), imported(client, payments + "browser.ts"),
      imported(payments + "index.ts", implementation), imported(facade, orders + "index.ts"),
      { ...imported(client, implementation), status: "unknown" },
    ]))).toEqual([]);
  });

  it("checks missing additional declarations and private imports from facades", () => {
    expect(evaluateWorkspaceGraph(graph(source.slice(0, -1), [imported(facade, implementation)]))).toMatchObject([
      { ruleId: "STRUCTURE-011", path: payments + "browser.ts" },
      { ruleId: "BOUNDARY-070", path: facade, line: 2 },
    ]);
  });

  it("rejects nested files outside declared layers", () => {
    const path = orders + "helpers/stray.ts";
    expect(evaluateWorkspaceGraph(graph([...source, path]))).toMatchObject([{ ruleId: "STRUCTURE-012", path }]);
  });

  const empty = graph();
  const forwarding = graph();
  const cases = [
    { id: "STRUCTURE-011", path: orders + "index.ts", input: graph(source.filter(path => path !== orders + "index.ts")) },
    { id: "STRUCTURE-012", path: orders + "private.ts", input: graph([...source, orders + "private.ts"]) },
    { id: "STRUCTURE-013", path: prefix + "unknown/logic/file.ts", input: graph([...source, prefix + "unknown/logic/file.ts"]) },
    { id: "BOUNDARY-070", path: client, input: graph(source, [imported(client, implementation)]) },
    { id: "BOUNDARY-071", path: client, input: graph(source, [imported(client, orders + "index.ts")]) },
    { id: "BOUNDARY-072", path: client, input: graph(source, [imported(client, facade)]) },
    { id: "API-020", path: orders + "index.ts", input: { ...empty,
      featureFiles: empty.featureFiles.map(file => file.path === orders + "index.ts" ? { ...file, hasNamedExport: false } : file) } },
    { id: "API-021", path: orders + "index.ts", input: { ...forwarding,
      edges: [{ ...imported(orders + "index.ts", payments + "index.ts"), form: "re-export" }] } },
  ];
  it("covers every active package feature rule", () => {
    expect(cases.map(item => item.id)).toEqual(packageFeatureRuleIds);
  });

  it.each(cases)("$id respects controls on the expected file or importer and exposes activation", ({ id, path, input }) => {
    const check = (control: boolean | object) => checkWorkspaceGraph({ graph: input, rules: { [id]: control } });
    expect(check({ severity: "warning", exceptions: ["other/**"] })).toMatchObject([
      { ruleId: id, severity: "warning", location: { file: path } },
    ]);
    expect(check(false)).toEqual([]);
    expect(check({ exceptions: [path] })).toEqual([]);
    for (const policy of [{ layout: "flat" }, { layout: "layered" }, { enabled: false }]) {
      expect(evaluateWorkspaceGraph({ ...input, nodes: [{ ...node, packagePolicy: { ...node.packagePolicy, ...policy } }] })).toEqual([]);
    }
    const inspection = getRuleInspection(id);
    expect(inspection.configuration.inputs).toContainEqual(expect.objectContaining({ path: "packages.<id>.architecture.decisions.layout" }));
    expect(inspection.rule.executors).toContainEqual(expect.objectContaining({ rule: "workspace-graph" }));
  });
});
