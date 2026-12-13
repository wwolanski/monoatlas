/*
 * @scenario-id monoatlas-analyzer-analysis-r10-execution
 * @targets package:analyzer
 * @scenario resolves native rule controls from the deepest declared owner, including a root application
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: resolves native rule controls from the deepest declared owner, including a root application
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { analyzeRepository as analyzePublicRepository } from "@monoatlas/analyzer";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";
import { analyzeWorkspace } from "../../../src/features/analysis/application/analyze-workspace.js";

import type {
  WorkspaceContext,
  WorkspaceGraph,
  WorkspaceInventory,
  WorkspaceOperations,
} from "../../../src/features/analysis/application/ports/out/types/workspace-operations-port.js";

type FixtureApplication = {
  id: string;
  workspaceId: string;
  root: string;
  units: readonly string[];
  rules?: Record<string, boolean>;
};

type FixturePackage = {
  id: string;
  workspaceId: string;
  root: string;
  name: string;
  capabilities: readonly string[];
};

type FixtureConfig = ReturnType<typeof repositoryModelConfig> & {
  model: ReturnType<typeof resolveRepositoryModel>;
};

type FixtureContext = WorkspaceContext & {
  config: FixtureConfig;
  execution?: { maxConcurrency?: number; concurrency?: number };
};

type TestingResult = Awaited<ReturnType<NonNullable<WorkspaceOperations["runTesting"]>>>;
type ProviderDispatch = NonNullable<WorkspaceOperations["runProviders"]>;

type FixtureNode = WorkspaceInventory["nodes"][number] & { workspaceId: string };

interface SetupOptions {
  scope?: WorkspaceContext["scope"];
  command?: WorkspaceContext["command"];
  apps?: readonly FixtureApplication[];
  servers?: readonly FixtureApplication[];
  packages?: readonly FixturePackage[];
  graphChanges?: Partial<WorkspaceGraph>;
}

function setup({ scope, command = "check", apps, servers, packages, graphChanges = {} }: SetupOptions = {}) {
  const declaredApps = apps ?? [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
    { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["users"] }];
  const declaration = repositoryModelConfig({
    apps: declaredApps,
    servers: servers ?? [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }],
    packages: packages ?? [], unmanaged: [],
  });
  for (const app of declaredApps) if (app.rules) declaration.applications[app.id].rules = app.rules;
  for (const app of declaredApps) {
    if (app.root === ".") declaration.workspaces[app.workspaceId].manifest = "package.json";
  }
  const config: FixtureConfig = { ...declaration, model: resolveRepositoryModel(declaration) };
  const nodes: FixtureNode[] = [
    { id: "$root", workspaceId: "$root", root: ".", owner: { kind: "repository" }, managed: true,
      manifestPath: "package.json", manifest: { name: "fixture" } },
    ...config.model.applications.map((app) => ({ id: app.workspaceId, workspaceId: app.workspaceId, root: app.root,
      owner: app.owner, managed: true,
      manifestPath: app.root === "." ? "package.json" : `${app.root}/package.json`, manifest: { name: `@fixture/${app.id}` } })),
  ];
  const files: WorkspaceInventory["files"] = config.model.applications.map((app) => ({ path: app.root === "." ? "src/main.ts" : `${app.root}/src/main.ts`, workspaceId: app.workspaceId, owner: app.owner }));
  const inventory: WorkspaceInventory = { nodes, files, excluded: [], issues: [] };
  const graph: WorkspaceGraph = { apiVersion: "monoatlas.workspace-graph/v1", nodes, edges: [], manifests: [], projects: [],
    unknown: [], errors: [], prerequisites: [], ...graphChanges };
  const providerDispatch = vi.fn<ProviderDispatch>(() => Promise.resolve([]));
  const baseOperations = {
    fingerprint: vi.fn<WorkspaceOperations["fingerprint"]>(() => "stable"),
    discover: vi.fn<WorkspaceOperations["discover"]>(() => inventory),
    discoverProjects: vi.fn<WorkspaceOperations["discoverProjects"]>(() => ({ projects: [], errors: [] })),
    observe: vi.fn<WorkspaceOperations["observe"]>(() => graph),
    evaluate: vi.fn<WorkspaceOperations["evaluate"]>(() => []),
    describeToolchain: vi.fn<NonNullable<WorkspaceOperations["describeToolchain"]>>(() => ({ providers: [], tools: [], limitations: [] })),
    runTesting: vi.fn<NonNullable<WorkspaceOperations["runTesting"]>>(() => Promise.resolve({ capabilities: {}, diagnostics: [], errors: [], records: [], unknown: [], limitations: [] })),
    runTools: vi.fn<NonNullable<WorkspaceOperations["runTools"]>>(() => Promise.resolve({ diagnostics: [], errors: [], execution: [] })),
    runClients: vi.fn<NonNullable<WorkspaceOperations["runClients"]>>(() => Promise.resolve({ diagnostics: [], errors: [], execution: [] })),
    runServers: vi.fn<NonNullable<WorkspaceOperations["runServers"]>>(() => Promise.resolve({ diagnostics: [], errors: [], execution: [] })),
  } satisfies Omit<WorkspaceOperations, "runProviders">;
  const operations: typeof baseOperations & { runProviders?: ProviderDispatch } = baseOperations;
  const context: FixtureContext = { root: "/repo", config, command, scope };
  return { operations, context, inventory, graph, providerDispatch };
}

function enableProviderDispatch(fixture: ReturnType<typeof setup>) {
  fixture.operations.runProviders = fixture.providerDispatch;
  return fixture.providerDispatch;
}

const ids = (apps: WorkspaceContext["config"]["model"]["applications"]) => apps.map((app) => app.id).sort();

describe("R10 workspace analysis execution and scope", () => {
  it("resolves native rule controls from the deepest declared owner, including a root application", async () => {
    const { operations, context } = setup({ apps: [
      { id: "root-app", workspaceId: "root-app", root: ".", units: ["orders"], rules: { "DEPS-003": false } },
      { id: "nested-app", workspaceId: "nested-app", root: "apps/admin", units: ["users"], rules: { "DEPS-003": true } },
    ] });

    const result = await analyzeWorkspace(operations, context);
    const statusByOwner: Record<string, string> = {};
    for (const { owner, status } of result.execution.records.filter(({ ruleId }) => ruleId === "DEPS-003")) {
      const ownerId = typeof owner === "string" ? owner : owner?.workspaceId;
      if (ownerId) statusByOwner[ownerId] = status;
    }

    expect(statusByOwner).toMatchObject({ "root-app": "disabled", "nested-app": "completed" });
  });

  it("retains a source-symlink discovery issue when no native checker produced STRUCTURE-003", async () => {
    const { operations, context, inventory } = setup();
    inventory.issues.push({ field: "apps/storefront/src/link", code: "source-symlink", message: "Source symlink was not traversed." });

    const result = await analyzeWorkspace(operations, context);

    expect(result.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: "workspace-discovery", field: "apps/storefront/src/link", code: "source-symlink" }),
    ]));
  });

  it("retains the canonical model while passing selected execution scope to client/server providers", async () => {
    const { operations, context } = setup({ scope: { mode: "selected", owners: ["storefront", "api"] } });
    operations.runClients.mockImplementation(({ config, analysisScope }) => Promise.resolve({ diagnostics: [], errors: [], execution: [],
      seenApplications: ids(config.model.applications), selectedWorkspaceIds: analysisScope.selectedWorkspaceIds }));
    operations.runServers.mockImplementation(({ config, analysisScope }) => Promise.resolve({ diagnostics: [], errors: [], execution: [],
      seenApplications: ids(config.model.applications), selectedWorkspaceIds: analysisScope.selectedWorkspaceIds }));

    const result = await analyzeWorkspace(operations, context);

    expect(operations.runClients.mock.results[0].value).toBeInstanceOf(Promise);
    expect(result).toMatchObject({
      apiVersion: "monoatlas.analysis/v2",
      execution: { apiVersion: "monoatlas.execution/v2" },
      coverage: { apiVersion: "monoatlas.workspace-coverage/v1" },
    });
    const coverage = result.coverage;
    const scope = result.scope;
    if (!coverage || !scope) throw new Error("Selected analysis should return coverage and scope.");
    const owners = Object.fromEntries(coverage.owners.map(({ workspaceId, status }) => [workspaceId, status]));
    expect(owners).toMatchObject({ storefront: "selected", api: "selected", admin: "not-selected" });
    expect(result.execution.records).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: expect.objectContaining({ workspaceId: "admin" }), ruleId: "DEPS-003", status: "not-selected" }),
    ]));
    expect(result.execution.records.filter(({ owner }) => typeof owner === "object" && owner !== null && owner.workspaceId === "admin")
      .every(({ status }) => status === "not-selected")).toBe(true);
    expect((await operations.runClients.mock.results[0].value)).toMatchObject({
      seenApplications: ["admin", "api", "storefront"], selectedWorkspaceIds: expect.arrayContaining(["api", "storefront"]),
    });
    expect((await operations.runServers.mock.results[0].value)).toMatchObject({
      seenApplications: ["admin", "api", "storefront"], selectedWorkspaceIds: expect.arrayContaining(["api", "storefront"]),
    });
    expect(result.status).toBe("partial");
    expect(result.ok).toBe(true);
    expect(coverage.repoWide).toBe(false);
    expect(scope.full).toBe(false);
    expect(scope.omittedWorkspaceIds).toEqual(["admin"]);
  });

  it("keeps package inventories in the report while passing compact provider identities into execution", async () => {
    const { operations, context } = setup();
    const provider = { name: "eslint", compatible: true, contentFingerprint: "abc" };
    const toolchain = { providers: [{ ...provider, runtimeDependencies: { packages: [{ name: "eslint", files: ["index.js"] }] } }], tools: [], limitations: [] };
    operations.describeToolchain.mockReturnValue(toolchain);

    const result = await analyzeWorkspace(operations, context);

    expect(result.toolchain).toEqual(toolchain);
    const toolsInput = operations.runTools.mock.calls[0]?.[0];
    const toolsToolchain = toolsInput?.toolchain;
    if (!toolsToolchain) throw new Error("Tool provider should receive its execution toolchain.");
    expect(toolsToolchain.providers).toEqual([provider]);
  });

  it("observes the full dependency graph for affected typecheck scope", async () => {
    const { operations, context, graph, inventory } = setup({ command: "typecheck",
      scope: { mode: "affected", paths: ["packages/contracts/src/index.ts"] },
      packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@fixture/contracts", capabilities: ["browser"] }] });
    const contracts = { id: "contracts", workspaceId: "contracts", root: "packages/contracts",
      owner: { kind: "package", packageId: "contracts", workspaceId: "contracts" }, managed: true,
      manifestPath: "packages/contracts/package.json", manifest: { name: "@fixture/contracts", dependencies: {} } };
    graph.nodes.push(contracts);
    graph.edges.push({ status: "resolved", runtime: "erased", fromWorkspaceId: "storefront", toWorkspaceId: "contracts" });
    graph.manifests ??= [];
    graph.manifests.push({ fromWorkspaceId: "storefront", toWorkspaceId: "contracts", name: "@fixture/contracts" });
    operations.discover.mockImplementation(() => ({ ...inventory, nodes: graph.nodes,
      files: [{ path: "packages/contracts/src/index.ts", workspaceId: "contracts", owner: contracts.owner }] }));

    const result = await analyzeWorkspace(operations, context);

    expect(operations.observe).toHaveBeenCalledOnce();
    if (!result.graph || !result.scope) throw new Error("Affected analysis should return graph and scope.");
    expect(result.graph.edges).toHaveLength(1);
    expect(result.scope.selectedWorkspaceIds).toContain("storefront");
    expect(result.scope.selectedWorkspaceIds).toContain("contracts");
    expect(result.execution.records.find(({ ruleId }) => ruleId === "DEPS-003")?.status).toBe("not-selected");
  });

  it("preserves global graph errors and forces conservative full scope", async () => {
    const graphError = { stage: "workspace-imports", code: "read-error", field: "apps/storefront/src/main.ts", message: "Read failed." };
    const { operations, context } = setup({ scope: { mode: "affected", paths: ["apps/storefront/src/main.ts"] },
      graphChanges: { errors: [graphError] } });

    const result = await analyzeWorkspace(operations, context);

    expect(result.scope).toMatchObject({ full: true, fallbackReasons: ["workspace-graph-has-errors"] });
    expect(result.errors).toContainEqual(graphError);
    expect(result.ok).toBe(false);
  });

  it("falls back to full scope for unknown impact and keeps provider errors unsuccessful", async () => {
    const { operations, context } = setup({ scope: { mode: "affected", paths: ["detached/new-file.ts"] } });
    operations.runClients.mockResolvedValue({ diagnostics: [], errors: [{ stage: "workspace-execution", code: "provider-failed", message: "client analysis failed" }], execution: [] });

    const result = await analyzeWorkspace(operations, context);

    expect(result.scope).toMatchObject({ full: true, fallbackReasons: ["changed-path-owner-unknown"], omittedWorkspaceIds: [] });
    const scope = result.scope;
    if (!scope) throw new Error("Affected analysis should return scope.");
    expect(scope.selectedWorkspaceIds).toEqual(["$root", "admin", "api", "storefront"]);
    expect(result.errors).toContainEqual(expect.objectContaining({ code: "provider-failed", message: "client analysis failed" }));
    expect(result.ok).toBe(false);
  });

  it("retains partial successes and ordered provider results when one provider fails", async () => {
    const fixture = setup({ scope: { mode: "selected", owners: ["storefront"] }, command: "check" });
    const { operations, context } = fixture;
    const output = (id: string) => ({ diagnostics: [], errors: [], execution: [
      { executor: { provider: "fixture", integration: "composition", rule: id }, owner: { kind: "repository" },
        status: "completed", scope: { kind: "repository", paths: [], coverage: "observed", description: id } },
    ] });
    enableProviderDispatch(fixture).mockImplementation(async ({ tasks }) => {
      const delayed = await Promise.all(tasks.map(async ({ id }) => {
        await new Promise((resolve) => setTimeout(resolve, id === "tools" ? 5 : 0));
        return id === "clients" ? { id, error: { code: "PROVIDER_WORKER_CRASH", message: "client worker crashed" } }
          : { id, output: output(id) };
      }));
      const byId = new Map(delayed.map((entry) => [entry.id, entry]));
      return tasks.map(({ id }) => {
        const reply = byId.get(id);
        if (!reply) throw new Error(`Missing fixture reply for ${id}.`);
        return reply;
      });
    });
    context.execution = { maxConcurrency: 2 };

    const result = await analyzeWorkspace(operations, context);

    expect(result.execution.records.map(({ executor }) => executor.rule)).toEqual(expect.arrayContaining(["tools", "servers"]));
    expect(result.errors).toContainEqual(expect.objectContaining({ stage: "workspace-execution", provider: "clients",
      code: "PROVIDER_WORKER_CRASH", message: "client worker crashed" }));
    expect(result.execution.records).toContainEqual(expect.objectContaining({ executor: expect.objectContaining({ rule: "workspace-clients" }), status: "failed" }));
    expect(result.ok).toBe(false);
    expect(result.status).toBe("error");
  });

  it("turns cancellation and invalid execution options into visible failed execution", async () => {
    const cancelledSetup = setup({ scope: { mode: "selected", owners: ["storefront"] } });
    cancelledSetup.context.execution = { maxConcurrency: 2 };
    enableProviderDispatch(cancelledSetup).mockImplementation(({ tasks }) => Promise.resolve(tasks.map(({ id }) => ({ id,
      error: { code: "PROVIDER_CANCELLED", message: "Provider analysis was cancelled." } }))));
    const cancelled = await analyzeWorkspace(cancelledSetup.operations, cancelledSetup.context);
    expect(cancelled.errors.filter(({ code }) => code === "PROVIDER_CANCELLED")).toHaveLength(3);
    expect(cancelled.execution.records.filter(({ status }) => status === "failed")).toHaveLength(3);
    expect(cancelled.ok).toBe(false);

    const invalidSetup = setup({ scope: { mode: "selected", owners: ["storefront"] } });
    invalidSetup.context.execution = { maxConcurrency: 0 };
    enableProviderDispatch(invalidSetup).mockImplementation(() => Promise.reject(new TypeError("maxConcurrency must be a positive integer.")));
    const invalid = await analyzeWorkspace(invalidSetup.operations, invalidSetup.context);
    expect(invalid.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: "workspace-execution", code: "invalid-execution", message: expect.stringContaining("maxConcurrency") }),
    ]));
    expect(invalid.execution.records.filter(({ status }) => status === "failed")).toHaveLength(3);
    expect(invalid.ok).toBe(false);
  });

  it("keeps evidence fingerprints stable across provider completion order, metrics and graph-cache counters", async () => {
    const testing = {
      capabilities: {},
      diagnostics: [],
      errors: [],
      records: [{
        executor: { provider: "monoatlas", integration: "native", rule: "testing-system" },
        owner: "application:storefront", status: "completed",
        scope: { kind: "paths", paths: ["apps/storefront/tests/save.unit.test.ts"], coverage: "observed", description: "Selected test files were observed." },
      }],
      unknown: [],
      limitations: [],
    } satisfies TestingResult;
    const serialSetup = setup({ scope: { mode: "selected", owners: ["storefront"] } });
    Object.assign(serialSetup.context.config, { testingSystem: {} });
    serialSetup.operations.runTesting.mockResolvedValue(testing);
    const serial = await analyzeWorkspace(serialSetup.operations, serialSetup.context);
    const reorderedSetup = setup({ scope: { mode: "selected", owners: ["storefront"] } });
    Object.assign(reorderedSetup.context.config, { testingSystem: {} });
    reorderedSetup.context.execution = { concurrency: 3 };
    reorderedSetup.operations.runTesting.mockClear();
    const graphWithCache = { ...reorderedSetup.graph, cache: { hits: 18, misses: 2 } };
    reorderedSetup.operations.observe.mockReturnValue(graphWithCache);
    enableProviderDispatch(reorderedSetup).mockImplementation(async ({ tasks }) => {
      const completed = await Promise.all([...tasks].reverse().map(async ({ id }) => {
        await new Promise((resolve) => setTimeout(resolve, id === "tools" ? 5 : 0));
        const output = id === "testing-static" ? { ...testing, execution: [] } : { diagnostics: [], errors: [], execution: [] };
        return { id, output, performance: { name: id, durationMs: id.length } };
      }));
      const byId = new Map(completed.map((entry) => [entry.id, entry]));
      return tasks.map(({ id }) => {
        const reply = byId.get(id);
        if (!reply) throw new Error(`Missing fixture reply for ${id}.`);
        return reply;
      });
    });
    const reordered = await analyzeWorkspace(reorderedSetup.operations, reorderedSetup.context);

    expect(reordered.evidenceFingerprint).toBe(serial.evidenceFingerprint);
    expect(reordered.execution).toEqual(serial.execution);
    expect(reordered.testing).toEqual(serial.testing);
    expect(reorderedSetup.operations.runTesting).not.toHaveBeenCalled();
    expect(reordered.performance.stages).not.toEqual(serial.performance.stages);
    expect((reordered.graph as (WorkspaceGraph & { cache: { hits: number; misses: number } }) | undefined)?.cache)
      .toEqual({ hits: 18, misses: 2 });
  });

  it("marks selected evidence stale and unsuccessful when source inputs change during execution", async () => {
    const { operations, context } = setup({ scope: { mode: "selected", owners: ["storefront"] } });
    operations.fingerprint.mockReturnValueOnce("source-before").mockReturnValueOnce("observed-before")
      .mockReturnValueOnce("source-after").mockReturnValueOnce("observed-after");

    const result = await analyzeWorkspace(operations, context);

    expect(result.freshness.status).toBe("stale");
    expect(result.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "stale-inputs" })]));
    expect(result.ok).toBe(false);
    expect(result.status).toBe("error");
  });

  it("reports invalid scope as a structured non-success analysis result", async () => {
    const { operations, context } = setup({ scope: { mode: "selected", owners: ["missing-owner"] } });

    const result = await analyzeWorkspace(operations, context);

    expect(result.errors).toEqual(expect.arrayContaining([expect.objectContaining({ stage: "analysis-scope", code: "invalid-scope",
      message: expect.stringContaining("unknown managed workspace") })]));
    expect(result.ok).toBe(false);
    expect(result.coverage).toBeNull();
  });

  it("reports a test-root symlink through native execution without failing discovery", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-r10-symlink-"));
    try {
      fs.mkdirSync(path.join(root, ".monoatlas"));
      fs.mkdirSync(path.join(root, "tests"));
      fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "symlink-fixture", type: "module" }));
      fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ include: ["src/**/*.ts"] }));
      fs.writeFileSync(path.join(root, "outside.test.js"), "export {};\n");
      fs.symlinkSync("../outside.test.js", path.join(root, "tests", "linked.test.js"));
      const config = explicitFixtureConfig({
        applicationRoot: ".",
        paths: { tsconfig: "tsconfig.json" },
        testing: { client: { runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "v8" } },
        tools: { typecheck: { enabled: false }, knip: { enabled: false } },
      });
      fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));

      const result = await analyzePublicRepository({ root, command: "repo" });

      expect(result.errors).toEqual([]);
      expect(result.diagnostics).toContainEqual(expect.objectContaining({
        ruleId: "STRUCTURE-003", evidence: { path: "tests/linked.test.js", kind: "symbolic-link" },
      }));
      expect(result.execution.records).toContainEqual(expect.objectContaining({
        executor: expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "repository-symlink" }),
        ruleId: "STRUCTURE-003", owner: expect.objectContaining({ kind: "application", applicationId: "client" }),
        status: "completed", scope: expect.objectContaining({ coverage: "observed",
          paths: expect.arrayContaining([expect.stringMatching(/(?:^|\/)tests\/linked\.test\.js$/)]) }),
      }));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
