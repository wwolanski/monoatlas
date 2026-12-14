import { describe, expect, it } from "vitest";

import { checkWorkspaceGraph } from "#src/features/analysis/infrastructure/checks/workspace-graph.js";
import { packageFeatureRuleIds, packageFeatureRulePaths } from "#src/features/architecture/domain/package-feature-boundaries.js";
import { evaluateWorkspaceGraph, evaluateWorkspaceGraphResult } from "#src/features/architecture/domain/workspace-graph.js";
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

describe("module privacy and distribution facades", () => {
  const entry = payments + "index.ts";
  const db = payments + "infra/db.ts";
  const peer = "packages/core/src/sdk.ts";
  const policy = { ...node.packagePolicy, layers: { ...node.packagePolicy.layers, infrastructure: "src/units/{feature}/infra" },
    sourceEntrypoints: ["src/index.ts", "src/sdk.ts"], facade: { directEntries: true, explicitExports: false, stableNames: false } };
  const expose = (path: string, target: string, name = "db") => ({
    ...imported(path, target), form: "re-export", importedNames: [name],
  });
  const input = (edges: ReturnType<typeof imported>[], overrides: object = {}) => ({
    ...graph([...source, db, peer], edges), nodes: [{ ...node, packagePolicy: { ...policy, ...overrides } }],
  });

  it.each([
    { id: "API-001", path: entry, bad: expose(entry, db), good: expose(entry, implementation) },
    { id: "BOUNDARY-008", path: client, bad: imported(client, db), good: imported(client, entry) },
    { id: "BOUNDARY-073", path: facade, bad: expose(facade, peer), good: expose(facade, entry) },
  ])("$id checks its own path, controls and documented graph executor", ({ id, path, bad, good }) => {
    const check = (control: boolean | object) => checkWorkspaceGraph({ graph: input([bad]), rules: { [id]: control } })
      .filter(item => item.ruleId === id);
    expect(check({ severity: "warning", exceptions: [peer] })).toMatchObject([{ severity: "warning", location: { file: path, line: 2 } }]);
    expect(check(false)).toEqual([]);
    expect(check({ exceptions: [path] })).toEqual([]);
    expect(evaluateWorkspaceGraph(input([good]))).toEqual([]);
    expect(getRuleInspection(id).rule.executors).toContainEqual(expect.objectContaining({ rule: "workspace-graph" }));
  });

  it("exposes the actual entry selectors and independent facade decisions in public inspection", () => {
    const paths = (id: string) => getRuleInspection(id).configuration.inputs.map(input => input.path);
    for (const id of ["API-001", "API-002", "API-003", "API-004", "API-005", "API-020", "API-024"]) {
      expect(paths(id), id).toEqual(expect.arrayContaining([
        "rules.BOUNDARY-007.options.entrypoints", "applications.<id>.architecture.entries.public",
        "packages.<id>.architecture.features.<name>.decisions.public-entries",
      ]));
    }
    const decisionPrefix = "packages.<id>.architecture.decisions.facade.";
    expect(paths("API-003")).toContain(decisionPrefix + "explicitExports");
    expect(paths("API-004")).toContain(decisionPrefix + "stableNames");
    expect(paths("API-020")).toContain("applications.<id>.architecture.decisions.named-exports");
    expect(paths("BOUNDARY-073")).toContain(decisionPrefix + "directEntries");
    expect(paths("BOUNDARY-073")).not.toContain("packages.<id>.architecture.decisions.layout");
  });

  it("keeps distribution bypass, module exposure and selected peer-facade policy independent", () => {
    expect(evaluateWorkspaceGraph(input([expose(facade, db)])).map(item => item.ruleId)).toEqual(["BOUNDARY-070"]);
    expect(evaluateWorkspaceGraph(input([expose(facade, peer)], { facade: null }))).toEqual([]);
    expect(evaluateWorkspaceGraph(input([expose(entry, db)]))).toMatchObject([
      { ruleId: "API-001", details: expect.stringContaining("db") },
    ]);
    expect(evaluateWorkspaceGraph(input([expose(entry, db, "cache")]))).toMatchObject([
      { ruleId: "API-001", details: expect.stringContaining("cache") },
    ]);
  });

  it("uses only declared package sources as single-module layered entries", () => {
    const edges = [expose(facade, db), expose(entry, db)];
    expect(evaluateWorkspaceGraph(input(edges, { layout: "layered" }))).toMatchObject([{ ruleId: "API-001", path: facade }]);
    expect(evaluateWorkspaceGraph(input(edges, { layout: "flat" }))).toEqual([]);
  });

  it("rejects package entries that point directly to private infrastructure", () => {
    const directEntry = "src/units/payments/infra/db.ts";
    const check = (packageNode: typeof node) => evaluateWorkspaceGraph({ nodes: [packageNode], edges: [] })
      .filter(item => item.ruleId === "API-001");
    const sourceEntrypoint = { ...node, packagePolicy: { ...policy, layout: "layered" as const,
      sourceEntrypoints: [...policy.sourceEntrypoints, directEntry] } };
    const contractEntry = { ...node, packagePolicy: { ...policy, layout: "layered" as const },
      packageContract: { entries: { "./built-in-spawn-overviews": { source: directEntry } } } };

    expect(check(sourceEntrypoint)).toMatchObject([{ path: db, details: expect.stringContaining("directly to private infrastructure") }]);
    const featureContract = { ...contractEntry, packagePolicy: {
      ...policy, layout: "feature-layered" as const, allowedDependencies: null, enforcePublicImports: true,
      layers: { ...policy.layers, domain: "src/units/{feature}/domain", composition: "src/units/{feature}/wire", ui: "src/units/{feature}/ui" },
      features: { orders: { portsAndAdapters: false, portsAndAdaptersLayout: null }, payments: { ...features.payments, portsAndAdapters: false, portsAndAdaptersLayout: null } },
    } };
    expect(check(featureContract)).toMatchObject([{ path: db, details: expect.stringContaining("manifest export") }]);
    expect(packageFeatureRulePaths(featureContract, "API-001", [db, client])).toEqual([db]);
    expect(packageFeatureRulePaths(featureContract, "API-025", [db, client])).toEqual([]);
    const controls = (control: boolean | object) => checkWorkspaceGraph({
      graph: { ...graph([...source, db]), nodes: [featureContract] }, rules: { "API-001": control },
    }).filter(item => item.ruleId === "API-001");
    expect(controls(true)).toHaveLength(1);
    expect(controls(false)).toEqual([]);
    expect(controls({ exceptions: [db] })).toEqual([]);
    expect(check(contractEntry)).toMatchObject([{ path: db, details: expect.stringContaining("directly to private infrastructure") }]);
    expect(check({ ...node, packagePolicy: { ...policy, layout: "flat" as const,
      sourceEntrypoints: [...policy.sourceEntrypoints, directEntry] } })).toEqual([]);
  });
});

it("requires resolved auto layers and keeps wildcard ambiguity separate from a known export", () => {
  const infrastructure = "packages/core/src/impl";
  const policy = { ...node.packagePolicy, layout: "auto", layers: { application: "src/logic", infrastructure: "src/impl" } };
  const declared = { ...node, packagePolicy: policy };
  const transfer = (path: string, target: string, name: string) => ({
    ...imported(path, target), form: "re-export", importedNames: [name],
  });
  const direct = transfer(facade, infrastructure + "/db.ts", "db");
  const observed = { ...declared, observedRoles: policy.layers };
  expect(evaluateWorkspaceGraph({ nodes: [declared], edges: [direct] })).toEqual([]);
  expect(evaluateWorkspaceGraph({ nodes: [observed], edges: [direct] })).toMatchObject([{ ruleId: "API-001" }]);
  const pass = "packages/core/src/logic/pass.ts";
  const ambiguous = [transfer(facade, pass, "db"), transfer(pass, infrastructure + "/db.ts", "*"),
    transfer(pass, "packages/core/src/logic/other.ts", "*")];
  const result = evaluateWorkspaceGraphResult({ nodes: [observed], edges: [...ambiguous, direct] });
  expect(result.unknown).toMatchObject([{ rule: "API-001", path: facade, reason: expect.stringContaining("wildcard") }]);
  expect(result.findings).toMatchObject([{ ruleId: "API-001", path: facade }]);
  const duplicate = evaluateWorkspaceGraphResult({ nodes: [observed], edges: [
    transfer(facade, pass, "db"), transfer(pass, infrastructure + "/db.ts", "db"),
    transfer(pass, "packages/core/src/logic/other.ts", "db"),
  ] });
  expect(duplicate.unknown).toMatchObject([{ rule: "API-001", path: facade, reason: expect.stringContaining("explicit") }]);
  expect(duplicate.findings).toEqual([]);
});

it("checks application named entries and supplements direct client policies with indirect origins", () => {
  const entry = orders + "custom.ts";
  const target = orders + "infra/db.ts";
  const pass = orders + "logic/relay.ts";
  const owner = { kind: "application", applicationId: "web", workspaceId: "core" };
  const app = { id: "core", root: "packages/core", owner, managed: true };
  const featureFiles = [{ workspaceId: "core", path: entry, hasNamedExport: false },
    { workspaceId: "core", path: target, infrastructureOwner: "orders" }];
  const transfer = (path: string, to: string) => ({ ...imported(path, to), form: "re-export", importedNames: ["db"] });
  expect(evaluateWorkspaceGraph({ nodes: [app], featureFiles, edges: [transfer(entry, target)] }))
    .toMatchObject([{ ruleId: "API-020", path: entry }]);
  expect(evaluateWorkspaceGraph({ nodes: [app], featureFiles, edges: [transfer(entry, pass), transfer(pass, target),
    { ...imported(payments + "logic/client.ts", entry), fromOwner: { ...owner, kind: "business-unit", unitId: "payments" },
      importedNames: ["db"] }] }).map(item => item.ruleId).sort()).toEqual(["API-001", "API-020", "BOUNDARY-008"]);
});
