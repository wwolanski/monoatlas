import { describe, expect, it, vi } from "vitest";

import { analyzeWorkspace, executeWorkspace, planWorkspace } from "#src/features/analysis/application/analyze-workspace.js";
import { finalizeWorkspace } from "#src/features/analysis/application/finalize-workspace.js";
import type { PreparedProviders, ProviderOutput, WorkspaceConfig, WorkspaceContext, WorkspaceGraph, WorkspaceInventory, WorkspaceOperations,
  WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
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
  const operations = { fingerprint: vi.fn<WorkspaceOperations["fingerprint"]>(() => "stable"),
    discover: vi.fn<WorkspaceOperations["discover"]>(() => inventory),
    discoverProjects: vi.fn<WorkspaceOperations["discoverProjects"]>(() => ({ projects: [], errors: [] })),
    observe: vi.fn<WorkspaceOperations["observe"]>(() => ({ nodes: inventory.nodes, edges: [], manifests: [], projects: [], unknown: [], errors: [], prerequisites: [] })),
    evaluate: vi.fn<WorkspaceOperations["evaluate"]>(() => []),
    runTools: vi.fn<NonNullable<WorkspaceOperations["runTools"]>>(() => Promise.resolve({ diagnostics: [], errors: [], execution: [] })),
    runClients: vi.fn<NonNullable<WorkspaceOperations["runClients"]>>(() => Promise.resolve({ diagnostics: [], errors: [], execution: [] })) };
  const context: WorkspaceContext = { root: "/repo", config, command: "repo" };
  return { operations, context, owner, inventory };
}

describe("R2 analysis orchestration", () => {
  it("returns a read plan without invoking any execution operation", () => {
    const { operations, context } = setup();
    const runTesting = vi.fn<NonNullable<WorkspaceOperations["runTesting"]>>(() =>
      Promise.resolve({ diagnostics: [], records: [], capabilities: {}, unknown: [] }));
    const executePrepared = vi.fn<PreparedProviders["execute"]>(() => Promise.resolve([]));
    const recordPrepared = vi.fn<PreparedProviders["record"]>(() => {});
    const prepareProviders = vi.fn<NonNullable<WorkspaceOperations["prepareProviders"]>>(() => ({
      execute: executePrepared,
      record: recordPrepared,
    }));
    const runOwnerChecks = vi.fn<NonNullable<WorkspaceOperations["runOwnerChecks"]>>(() => ({ diagnostics: [], errors: [], execution: [] }));
    const runExtensionChecks = vi.fn<NonNullable<WorkspaceOperations["runExtensionChecks"]>>(() =>
      Promise.resolve({ diagnostics: [], errors: [], execution: [] }));
    const runPackagePorts = vi.fn<NonNullable<WorkspaceOperations["runPackagePorts"]>>(() =>
      ({ diagnostics: [], errors: [], execution: [], graph: {}, unknown: [] }));
    context.config.testingSystem = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [], suites: [], gates: [], requirements: [], quarantine: [], deviations: [] };
    const withTesting: WorkspaceOperations = { ...operations, prepareProviders, runTesting, runOwnerChecks, runExtensionChecks, runPackagePorts };

    const planned = planWorkspace(withTesting, context);

    expect(planned).toMatchObject({ kind: "ready", plan: { kind: "read" } });
    expect(prepareProviders).toHaveBeenCalledOnce();
    expect(planned.kind === "ready" ? planned.preparedProviders : undefined).toBeDefined();
    expect(executePrepared).not.toHaveBeenCalled();
    expect(recordPrepared).not.toHaveBeenCalled();
    expect(operations.evaluate).not.toHaveBeenCalled();
    expect(operations.runTools.mock.calls).toHaveLength(0);
    expect(operations.runClients.mock.calls).toHaveLength(0);
    expect(runOwnerChecks).not.toHaveBeenCalled();
    expect(runExtensionChecks).not.toHaveBeenCalled();
    expect(runPackagePorts).not.toHaveBeenCalled();
    expect(runTesting).not.toHaveBeenCalled();
  });

  type FixtureOperations = ReturnType<typeof setup>["operations"];
  const stoppedPlanCases: { label: string; decorate: (operations: FixtureOperations) => FixtureOperations; overrides: Partial<WorkspaceContext>;
    message: string; calls: { fingerprint: number; discover: number; discoverProjects: number; observe: number } }[] = [
    { label: "unsupported arguments", decorate: (operations) => operations, overrides: { command: "lint" as const, eslintArgs: ["--cache"] },
      message: "Workspace analysis does not support forwarded ESLint arguments", calls: { fingerprint: 0, discover: 0, discoverProjects: 0, observe: 0 } },
    { label: "workspace discovery failure", decorate: (operations) => ({ ...operations,
      discover: vi.fn<WorkspaceOperations["discover"]>(() => { throw new Error("discovery failed"); }) }), overrides: {},
      message: "discovery failed", calls: { fingerprint: 1, discover: 1, discoverProjects: 0, observe: 0 } },
    { label: "project discovery failure", decorate: (operations) => ({ ...operations,
      discoverProjects: vi.fn<WorkspaceOperations["discoverProjects"]>(() => { throw new Error("project discovery failed"); }) }), overrides: {},
      message: "project discovery failed", calls: { fingerprint: 1, discover: 1, discoverProjects: 1, observe: 0 } },
    { label: "observation failure", decorate: (operations) => ({ ...operations,
      observe: vi.fn<WorkspaceOperations["observe"]>(() => { throw new Error("observation failed"); }) }), overrides: {},
      message: "observation failed", calls: { fingerprint: 1, discover: 1, discoverProjects: 1, observe: 1 } },
  ];

  it.each(stoppedPlanCases)("stops planning after $label and does not invoke providers", ({ decorate, overrides, message, calls }) => {
    const { operations: base, context: baseContext } = setup();
    const operations = decorate(base);
    const context: WorkspaceContext = { ...baseContext, ...overrides };

    const planned = planWorkspace(operations, context);

    expect(planned).toMatchObject({ kind: "stopped", report: { errors: [expect.objectContaining({ message: expect.stringContaining(message) })] } });
    expect(operations.runTools.mock.calls).toHaveLength(0);
    expect(operations.runClients.mock.calls).toHaveLength(0);
    expect({ fingerprint: operations.fingerprint.mock.calls.length, discover: operations.discover.mock.calls.length,
      discoverProjects: operations.discoverProjects.mock.calls.length, observe: operations.observe.mock.calls.length }).toEqual(calls);
  });

  it("keeps direct and pooled testing failures and provider records in the same logical order", async () => {
    const makeRecord = (rule: string): WorkspaceRecord => ({
      executor: { provider: "fixture", integration: "workspace", rule }, owner: { kind: "repository" }, status: "completed",
      scope: { kind: "repository", paths: [], coverage: "observed", description: rule },
    });
    const providerOutput = (rule: string): ProviderOutput => ({ diagnostics: [], errors: [], execution: [makeRecord(rule)] });
    const run = async (pooled: boolean) => {
      const { operations, context } = setup();
      const order: string[] = [];
      context.config.testingSystem = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
        owners: [], suites: [], gates: [], requirements: [], quarantine: [], deviations: [] };
      const runTesting = vi.fn<NonNullable<WorkspaceOperations["runTesting"]>>().mockRejectedValue({ message: "static testing failure" });
      const runTools = vi.fn<NonNullable<WorkspaceOperations["runTools"]>>(() => {
        order.push("tools");
        return Promise.resolve(providerOutput("tools"));
      });
      const runClients = vi.fn<NonNullable<WorkspaceOperations["runClients"]>>(() => {
        order.push("clients");
        return Promise.reject(new Error("client provider failure"));
      });
      let dispatchedTaskIds: string[] = [];
      const runProviders = vi.fn<NonNullable<WorkspaceOperations["runProviders"]>>(({ tasks }) => {
        order.push("runProviders");
        dispatchedTaskIds = tasks.map(({ id }) => id);
        return Promise.resolve(tasks.map(({ id }) => id === "testing-static"
          ? { id, error: { message: "[object Object]" } }
          : id === "clients" ? { id, error: { code: "provider-error", message: "client provider failure" } }
            : { id, output: providerOutput(id) }));
      });
      const withProviders: WorkspaceOperations = { ...operations, runTesting, runTools, runClients,
        ...(pooled ? { runProviders } : {}) };
      if (pooled) context.execution = { concurrency: 1 };

      const planned = planWorkspace(withProviders, context);
      if (planned.kind !== "ready") throw new Error("Expected a read plan.");
      expect(runTesting).not.toHaveBeenCalled();
      expect(runTools).not.toHaveBeenCalled();
      expect(runClients).not.toHaveBeenCalled();
      expect(runProviders).not.toHaveBeenCalled();
      const execution = await executeWorkspace(withProviders, context, planned);
      const report = finalizeWorkspace(withProviders, execution);

      const observations = { discover: operations.discover.mock.calls.length, projects: operations.discoverProjects.mock.calls.length,
        graph: operations.observe.mock.calls.length, evaluate: operations.evaluate.mock.calls.length, fingerprint: operations.fingerprint.mock.calls.length };
      return { report, order, runTesting, runTools, runClients, runProviders, dispatchedTaskIds, observations };
    };

    const direct = await run(false);
    const pooled = await run(true);

    expect(direct.order).toEqual(["tools", "clients"]);
    expect(direct.runTesting.mock.invocationCallOrder[0]).toBeLessThan(direct.runTools.mock.invocationCallOrder[0]);
    expect(pooled.order).toEqual(["runProviders"]);
    expect(direct.runTesting).toHaveBeenCalledOnce();
    expect(direct.runTools).toHaveBeenCalledOnce();
    expect(direct.runClients).toHaveBeenCalledOnce();
    expect(pooled.runTesting).not.toHaveBeenCalled();
    expect(pooled.runTools).not.toHaveBeenCalled();
    expect(pooled.runClients).not.toHaveBeenCalled();
    expect(pooled.runProviders).toHaveBeenCalledOnce();
    expect(pooled.dispatchedTaskIds).toEqual(["testing-static", "tools", "clients"]);
    expect(direct.observations).toEqual({ discover: 1, projects: 1, graph: 1, evaluate: 1, fingerprint: 4 });
    expect(pooled.observations).toEqual(direct.observations);
    expect(direct.report.errors.map(({ stage, provider, message }) => [stage, provider, message]))
      .toEqual(pooled.report.errors.map(({ stage, provider, message }) => [stage, provider, message]));
    expect(direct.report.errors.map(({ message }) => message)).toContain("[object Object]");
    expect(direct.report.execution.records.map(({ executor, ruleId, status }) => [executor.rule, ruleId, status]))
      .toEqual(pooled.report.execution.records.map(({ executor, ruleId, status }) => [executor.rule, ruleId, status]));
  });

  it("keeps partial project discovery errors visible while continuing observation", () => {
    const { operations, context } = setup();
    const projectError = { stage: "workspace-projects", code: "project-input-error", message: "One project is unavailable." };
    operations.discoverProjects.mockReturnValue({ projects: [], errors: [projectError] });

    const planned = planWorkspace(operations, context);

    expect(planned.kind).toBe("ready");
    expect(operations.observe.mock.calls).toHaveLength(1);
    expect(operations.observe.mock.calls[0]?.[0]).toMatchObject({ projectErrors: [projectError] });
  });

  it("defers lint writes until execution, runs each group once, and re-observes with a fresh resolver", async () => {
    const { operations, context } = setup();
    const resolver = { generation: "after-fix" };
    const createResolverContext = vi.fn(() => resolver);
    const order: string[] = [];
    const withFix = {
      ...operations,
      createResolverContext,
      runTools: vi.fn<NonNullable<WorkspaceOperations["runTools"]>>((input) => {
        order.push(input.eslintArgs?.includes("--fix") ? "tools-fix" : "tools-read");
        return Promise.resolve({ diagnostics: [], errors: [], execution: [] });
      }),
      runClients: vi.fn<NonNullable<WorkspaceOperations["runClients"]>>((input) => {
        order.push(input.eslintArgs?.includes("--fix") ? "clients-fix" : "clients-read");
        return Promise.resolve({ diagnostics: [], errors: [], execution: [] });
      }),
    } satisfies WorkspaceOperations;
    const lintContext: WorkspaceContext = { ...context, command: "lint", eslintArgs: ["--fix"] };

    const planned = planWorkspace(withFix, lintContext);

    expect(planned).toMatchObject({ kind: "ready", plan: { kind: "fix" } });
    expect(order).toEqual([]);
    expect(withFix.runTools).not.toHaveBeenCalled();
    expect(withFix.runClients).not.toHaveBeenCalled();
    if (planned.kind !== "ready") throw new Error("Expected a fix plan.");

    const execution = await executeWorkspace(withFix, lintContext, planned);
    const report = finalizeWorkspace(withFix, execution);

    expect(order).toEqual(["tools-fix", "clients-fix", "tools-read", "clients-read"]);
    expect(withFix.runTools.mock.calls.filter(([input]) => input.eslintArgs?.includes("--fix"))).toHaveLength(1);
    expect(withFix.runClients.mock.calls.filter(([input]) => input.eslintArgs?.includes("--fix"))).toHaveLength(1);
    expect(createResolverContext).toHaveBeenCalledOnce();
    expect(operations.discover).toHaveBeenCalledTimes(2);
    expect(operations.discover.mock.calls[1]?.[0]).toMatchObject({ resolverContext: resolver });
    expect(report.freshness.status).toBe("current");
  });

  it("retains an earlier write and merges a later write failure with the ordinary read report", async () => {
    const { operations, context, inventory, owner } = setup();
    let source = "before";
    const observations: string[] = [];
    operations.discover.mockImplementation(() => {
      observations.push(source);
      return inventory;
    });
    operations.fingerprint.mockImplementation(() => source);
    const sharedError = { stage: "client-read", message: "Already visible", owner };
    const writeError = { stage: "client-write", code: "fixture-write-error", message: "Second group failed", owner };
    const evidenceFingerprint = vi.fn<NonNullable<WorkspaceOperations["evidenceFingerprint"]>>((report) =>
      `${source}:${report.errors.length}`);
    const withFix = {
      ...operations,
      createResolverContext: vi.fn(() => ({})),
      evidenceFingerprint,
      runTools: vi.fn<NonNullable<WorkspaceOperations["runTools"]>>((input) => {
        if (input.eslintArgs?.includes("--fix")) source = "after";
        return { diagnostics: [], errors: [], execution: [] };
      }),
      runClients: vi.fn<NonNullable<WorkspaceOperations["runClients"]>>((input) => ({
        diagnostics: [], errors: input.eslintArgs?.includes("--fix") ? [writeError, sharedError] : [sharedError], execution: [],
      })),
    } satisfies WorkspaceOperations;
    const report = await analyzeWorkspace(withFix, { ...context, command: "lint", eslintArgs: ["--fix"] });

    expect(source).toBe("after");
    expect(observations).toEqual(["before", "after"]);
    expect(withFix.runTools.mock.calls.filter(([input]) => input.eslintArgs?.includes("--fix"))).toHaveLength(1);
    expect(withFix.runClients.mock.calls.filter(([input]) => input.eslintArgs?.includes("--fix"))).toHaveLength(1);
    expect(report.errors).toEqual([sharedError, { ...writeError, stage: "eslint-fix" }]);
    expect(report).toMatchObject({ ok: false, status: "error", freshness: { status: "current" }, evidenceFingerprint: "after:2" });
    expect(evidenceFingerprint).toHaveBeenCalledExactlyOnceWith(report);
  });

  it("stops the second write group when cancellation arrives between groups", async () => {
    const { operations, context } = setup();
    const controller = new AbortController();
    const createResolverContext = vi.fn(() => ({}));
    const runTesting = vi.fn<NonNullable<WorkspaceOperations["runTesting"]>>(() =>
      Promise.resolve({ diagnostics: [], records: [], capabilities: {}, unknown: [] }));
    const runOwnerChecks = vi.fn<NonNullable<WorkspaceOperations["runOwnerChecks"]>>(() => ({ diagnostics: [], errors: [], execution: [] }));
    const runExtensionChecks = vi.fn<NonNullable<WorkspaceOperations["runExtensionChecks"]>>(() =>
      Promise.resolve({ diagnostics: [], errors: [], execution: [] }));
    const runPackagePorts = vi.fn<NonNullable<WorkspaceOperations["runPackagePorts"]>>(() =>
      ({ diagnostics: [], errors: [], execution: [], graph: {}, unknown: [] }));
    const evidenceFingerprint = vi.fn((report: Parameters<NonNullable<WorkspaceOperations["evidenceFingerprint"]>>[0]) =>
      `errors-${report.errors.length}`);
    const withFix = {
      ...operations,
      createResolverContext,
      evidenceFingerprint,
      runTesting,
      runOwnerChecks,
      runExtensionChecks,
      runPackagePorts,
      runTools: vi.fn<NonNullable<WorkspaceOperations["runTools"]>>((input) => {
        void input;
        controller.abort(new Error("cancel between write groups"));
        return Promise.resolve({ diagnostics: [], errors: [], execution: [] });
      }),
      runClients: vi.fn<NonNullable<WorkspaceOperations["runClients"]>>((input) => {
        void input;
        return Promise.resolve({ diagnostics: [], errors: [], execution: [] });
      }),
    } satisfies WorkspaceOperations;
    context.config.testingSystem = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [], suites: [], gates: [], requirements: [], quarantine: [], deviations: [] };
    const lintContext: WorkspaceContext = { ...context, command: "lint", eslintArgs: ["--fix"], signal: controller.signal };
    const planned = planWorkspace(withFix, lintContext);
    if (planned.kind !== "ready") throw new Error("Expected a fix plan.");

    const execution = await executeWorkspace(withFix, lintContext, planned);
    const report = finalizeWorkspace(withFix, execution);

    expect(withFix.runTools.mock.calls.filter(([input]) => input.eslintArgs?.includes("--fix"))).toHaveLength(1);
    expect(withFix.runClients.mock.calls.filter(([input]) => input.eslintArgs?.includes("--fix"))).toHaveLength(0);
    expect(createResolverContext).not.toHaveBeenCalled();
    expect(operations.discover).toHaveBeenCalledOnce();
    expect(operations.discoverProjects).toHaveBeenCalledOnce();
    expect(operations.observe).not.toHaveBeenCalled();
    expect(operations.evaluate).not.toHaveBeenCalled();
    expect(runTesting).not.toHaveBeenCalled();
    expect(runOwnerChecks).not.toHaveBeenCalled();
    expect(runExtensionChecks).not.toHaveBeenCalled();
    expect(runPackagePorts).not.toHaveBeenCalled();
    expect(report.limitations).toContain("Autofix was interrupted. Earlier writes may have changed files.");
    expect(report.errors).toContainEqual(expect.objectContaining({ stage: "eslint-fix", message: "cancel between write groups" }));
    expect(report.evidenceFingerprint).toBe(`errors-${report.errors.length}`);
    expect(evidenceFingerprint).toHaveBeenLastCalledWith(report);
  });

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
    expect(result).toMatchObject({ ok: false, freshness: { status: "stale", causes: expect.arrayContaining([{ kind: "source", path: null }]) } });
    expect(result.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "stale-inputs", message: expect.stringContaining("source") })]));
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
    expect(result).toMatchObject({ ok: false, freshness: { status: "stale", causes: expect.arrayContaining([{ kind: "semantic", path: null }]) } });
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
