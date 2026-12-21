import { describe, expect, it, vi } from "vitest";

import { analyzeWorkspace } from "#src/features/analysis/application/analyze-workspace.js";
import type { WorkspaceConfig, WorkspaceContext, WorkspaceGraph, WorkspaceInventory, WorkspaceOperations } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { checkWorkspaceGraph } from "#src/features/analysis/infrastructure/checks/workspace-graph.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

function mapping(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fixtureTooling(value: unknown): value is WorkspaceConfig["tooling"] {
  return mapping(value) && mapping(value.rules) && mapping(value.tools) &&
    mapping(value.tools.output) && typeof value.tools.output.format === "string";
}

function setup() {
  const fixture = repositoryModelConfig({ apps: [], packages: [], unmanaged: [], servers: [{ id: "api", workspaceId: "api", root: "api", units: ["orders"] }] });
  const model = resolveRepositoryModel(fixture);
  const tooling: unknown = fixture.tooling;
  if (!fixtureTooling(tooling)) throw new TypeError("Expected repository tooling in workspace fixture");
  const config: WorkspaceConfig = { ...fixture, tooling, model };
  const owner = config.model.applications[0].owner;
  const node = { id: "api", workspaceId: "api", owner, root: "api", managed: true };
  const inventory: WorkspaceInventory = { nodes: [node],
    files: [{ path: "api/src/main.ts", workspaceId: "api", owner }], excluded: [], issues: [] };
  const operations = { fingerprint: vi.fn(() => "stable"), discover: vi.fn(() => inventory),
    discoverProjects: vi.fn(() => ({ projects: [], errors: [] })),
    observe: vi.fn<WorkspaceOperations["observe"]>(() => ({ nodes: inventory.nodes, edges: [], manifests: [], projects: [], unknown: [], errors: [], prerequisites: [] })),
    evaluate: vi.fn<WorkspaceOperations["evaluate"]>(() => []), runTools: vi.fn(() => Promise.resolve({ diagnostics: [], errors: [], execution: [] })),
    runClients: vi.fn(() => Promise.resolve({ diagnostics: [], errors: [], execution: [] })) };
  const context: WorkspaceContext = { root: "/repo", config, command: "repo" };
  return { operations, context, owner, inventory };
}

describe("R2 analysis orchestration", () => {
  it("reports selected workspace checks without inventing a server executor when none is supplied", async () => {
    const { operations, context, owner } = setup();
    const result = await analyzeWorkspace(operations, context);
    expect(result).toMatchObject({ apiVersion: "monoatlas.analysis/v2", ok: true, status: "observed", coverage: { repoWide: false }, freshness: { status: "current" } });
    expect(result.execution.records).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner, ruleId: "DEPS-003", status: "completed", scope: expect.objectContaining({ paths: ["api/src/main.ts"], coverage: "observed" }) }),
    ]));
    expect(result.execution.records.some(({ executor }) => executor.rule === "server-architecture")).toBe(false);
  });
  it("fails input conflicts before invoking any checker", async () => {
    const { operations, context, inventory } = setup();
    inventory.issues.push({ code: "duplicate-package-name", field: "api/package.json", message: "Ambiguous package name." });
    const result = await analyzeWorkspace(operations, context);
    expect(result.ok).toBe(false);
    expect(result.execution.records).toEqual([]);
    expect(result.coverage).toBeNull();
    expect(operations.observe).not.toHaveBeenCalled();
    expect(operations.runTools).not.toHaveBeenCalled();
  });
  it("does not convert computed imports or provider failure into a successful empty report", async () => {
    const { operations, context } = setup();
    operations.observe.mockReturnValue({ nodes: [], edges: [], errors: [], prerequisites: [], unknown: [{ path: "api/src/main.ts", fromWorkspaceId: "api", status: "unknown" }] });
    const unknown = await analyzeWorkspace(operations, context);
    expect(unknown).toMatchObject({ ok: false, status: "unknown" });
    expect(unknown.execution.records.find(({ ruleId }) => ruleId === "DEPS-003")?.scope.coverage).toBe("unknown");
    operations.runTools.mockRejectedValue(new Error("provider crash"));
    const failed = await analyzeWorkspace(operations, context);
    expect(failed.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "provider-error", message: "provider crash" })]));
    expect(failed.execution.records).toEqual(expect.arrayContaining([expect.objectContaining({ status: "failed" })]));
    expect(operations.runClients).toHaveBeenCalledTimes(2);
  });

  it("distinguishes an omitted owner's graph facts and test records from facts that block the selected scope", async () => {
    const { operations, context, inventory } = setup();
    const omitted = { kind: "package", packageId: "helper", workspaceId: "helper-workspace" };
    inventory.nodes.push({ id: "helper-workspace", owner: omitted, root: "packages/helper", managed: true });
    const file = "packages/helper/src/helper.ts";
    inventory.files.push({ path: file, workspaceId: "helper-workspace", owner: omitted });
    const omittedUnknown = { path: file, fromWorkspaceId: "helper-workspace", reason: "Computed import." };
    const selectedUnknown = { path: "api/src/main.ts", fromWorkspaceId: "api", reason: "Computed import." };
    const globalUnknown = { reason: "The provider could not determine ownership." };
    const graph: WorkspaceGraph = { nodes: inventory.nodes, edges: [], errors: [], prerequisites: [], unknown: [omittedUnknown] };
    operations.observe.mockReturnValue(graph);
    context.config.testingSystem = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [], suites: [], gates: [], requirements: [], quarantine: [], deviations: [] };
    const withTesting: WorkspaceOperations = {
      ...operations,
      runTesting: vi.fn(() => Promise.resolve({
        diagnostics: [], unknown: [], capabilities: {},
        records: [{
          owner: "package:helper", ruleId: "testing-fixture", status: "unknown",
          executor: { provider: "testing", integration: "testing-static", rule: "testing-fixture" },
          scope: { kind: "paths", paths: [file], coverage: "unknown", description: "Behavior review." },
        }],
      })),
    };
    const selectApi: WorkspaceContext = { ...context, scope: { mode: "selected", owners: ["api"] } };

    const separate = await analyzeWorkspace(withTesting, selectApi);
    expect(separate).toMatchObject({ ok: true, status: "partial", unknown: [], graph: { unknown: [omittedUnknown] } });
    const testingRecord = separate.coverage?.owners.find(({ workspaceId }) => workspaceId === "helper-workspace")
      ?.records.find(({ ruleId }) => ruleId === "testing-fixture");
    expect(testingRecord).toMatchObject({ status: "not-selected", scope: { paths: [], coverage: "unknown" } });
    const full = await analyzeWorkspace(withTesting, context);
    expect(full).toMatchObject({ ok: false, status: "unknown", unknown: [omittedUnknown] });

    graph.unknown.push(selectedUnknown, globalUnknown);
    const incomplete = await analyzeWorkspace(withTesting, selectApi);
    expect(incomplete).toMatchObject({ ok: false, status: "unknown", unknown: [selectedUnknown, globalUnknown] });

    graph.edges.push({ fromWorkspaceId: "api", toWorkspaceId: "helper-workspace", status: "resolved" });
    graph.unknown = [omittedUnknown];
    graph.errors.push({ stage: "workspace-graph", code: "repository-input-error", message: "Invalid repository input." });
    const dependency = await analyzeWorkspace(withTesting, selectApi);
    expect(dependency).toMatchObject({ ok: false, status: "error", unknown: [omittedUnknown] });
    expect(dependency.errors).toContainEqual(expect.objectContaining({ code: "repository-input-error" }));
  });
  it("retains executor outcome but invalidates a report when inputs change during checking", async () => {
    const { operations, context } = setup();
    operations.fingerprint.mockReturnValueOnce("before").mockReturnValueOnce("after");
    const result = await analyzeWorkspace(operations, context);
    expect(result).toMatchObject({ ok: false, freshness: { status: "stale" } });
    expect(result.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "stale-inputs" })]));
  });
  it("binds semantic compiler inputs before provider dispatch and rejects stale observations", async () => {
    const { operations, context } = setup();
    const types = { files: {} };
    const finish = vi.fn(() => true);
    const providerIdentity = vi.fn(() => "identity");
    const observed = "/dependencies/schema/index.d.ts";
    const result = await analyzeWorkspace({
      ...operations, finish, providerIdentity,
      observeSemanticPortTypes: () => ({ types, fingerprint: "compiler-input-digest", paths: [observed], current: () => false }),
    }, context);
    expect(operations.fingerprint).toHaveBeenCalledWith(context.root, expect.arrayContaining([observed]));
    expect(providerIdentity).toHaveBeenCalledWith(expect.objectContaining({ semanticFingerprint: "compiler-input-digest" }));
    expect(operations.runClients).toHaveBeenCalledWith(expect.objectContaining({ semanticPortTypes: types }));
    expect(finish).toHaveBeenCalledWith(false, expect.anything());
    expect(result).toMatchObject({ ok: false, freshness: { status: "stale" } });
    expect(result.errors).toContainEqual(expect.objectContaining({ code: "stale-inputs" }));
  });
  it("keeps command selection independent of disabled controls", async () => {
    const { operations, context } = setup();
    Object.assign(context.config.tooling.rules, { "DEPS-003": false });
    let result = await analyzeWorkspace(operations, context);
    expect(result.execution.records.find(({ ruleId }) => ruleId === "DEPS-003")?.status).toBe("disabled");
    result = await analyzeWorkspace(operations, { ...context, command: "typecheck" });
    expect(operations.observe).toHaveBeenCalledTimes(1);
    expect(result.execution.records.find(({ ruleId }) => ruleId === "DEPS-003")?.status).toBe("not-selected");
    expect(result.graph?.status).toBe("not-run");
  });

  it.each(["missing-artifact", "blocked"])('marks native app coverage unknown when a production graph reaches a %s edge', async (status) => {
    const { operations, context, inventory } = setup();
    const source = "api/src/main.ts";
    const owner = inventory.nodes[0].owner;
    const graph = { apiVersion: "monoatlas.workspace-graph/v1", nodes: inventory.nodes, errors: [], prerequisites: [], unknown: [],
      edges: [{ path: source, host: "node", kind: "value", runtime: "value", status, reason: `No evidence beyond ${status}`,
        fromWorkspaceId: "api", toWorkspaceId: "missing", packageName: "@shop/missing", specifier: "@shop/missing", target: "packages/missing/src/index.js" }],
      packageContractFacts: { productionRoots: [{ workspaceId: "api", owner, path: source, host: "node" }] } };
    operations.observe.mockReturnValue(graph);
    operations.evaluate.mockImplementation((input) => checkWorkspaceGraph(input));

    const result = await analyzeWorkspace(operations, context);

    expect(result.unknown).toEqual(expect.arrayContaining([expect.objectContaining({ rule: "BOUNDARY-046", workspaceId: "api", path: source })]));
    expect(result.execution.records).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner, ruleId: "BOUNDARY-046", scope: expect.objectContaining({ coverage: "unknown" }) }),
      expect.objectContaining({ owner, ruleId: "BOUNDARY-010", scope: expect.objectContaining({ coverage: "unknown" }) }),
    ]));
  });

  it("includes resolved declaration artifacts in public type rule execution scopes", async () => {
    const { operations, context, inventory } = setup();
    const owner = { kind: "package", packageId: "contracts", workspaceId: "contracts" };
    const contract = { kind: "contracts", distribution: "publishable", entries: { ".": { source: "src/index.ts", capabilities: ["node"], kind: "types" } } } as const;
    const pkg = { id: "contracts", root: "packages/contracts", owner, managed: true, packageContract: contract };
    inventory.nodes.push(pkg);
    inventory.files.push({ path: "packages/contracts/src/index.ts", workspaceId: "contracts", owner });
    const declaration = "packages/contracts/dist/index.d.ts";
    operations.observe.mockReturnValue({ nodes: inventory.nodes, edges: [], manifests: [], projects: [], unknown: [], errors: [], prerequisites: [],
      packageContractFacts: { declarationEntries: [{ workspaceId: "contracts", target: declaration, sourceTarget: "packages/contracts/src/index.ts" }],
        declarationEdges: [{ surfaceWorkspaceId: "contracts", path: declaration }], observedPaths: [declaration] } });

    const result = await analyzeWorkspace(operations, context);
    const contractScope = (rule: string) => result.execution.records.find(({ owner: recordOwner, ruleId }) =>
      typeof recordOwner === "object" && recordOwner?.packageId === "contracts" && ruleId === rule)?.scope.paths;
    expect(result.execution.records.find(({ ruleId }) => ruleId === "API-015")).toMatchObject({
      status: "unknown", scope: { coverage: "unknown", paths: [] },
    });
    expect(contractScope("API-007")).toContain(declaration);
    expect(contractScope("DEPS-016")).toContain(declaration);
  });
});
