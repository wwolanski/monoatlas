import { describe, expect, it, vi } from "vitest";

import { analyzeWorkspace } from "#src/features/analysis/application/analyze-workspace.js";
import { compareAnalysisReports } from "#src/features/analysis/domain/analysis-comparison.js";
import {
  compareRepositoryDesigns,
  createRepositoryDesign,
  createServerHttp,
  getRepositoryDesignGraphs,
  readAnalysisReviewReport,
  readRepositoryConfiguration,
  resolveRepositoryModel,
  type RepositoryModelConfig,
  type RepositorySystemConfig,
} from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

function report(overrides = {}) {
  return {
    apiVersion: "monoatlas.analysis/v2",
    version: "2.0.0",
    status: "observed",
    ok: true,
    errors: [],
    diagnostics: [
      { ruleId: "RULE-DISABLED", status: "disabled" },
      { ruleId: "RULE-EXCEPTED", status: "excepted" },
    ],
    configuration: { fingerprint: "config-a" },
    freshness: { status: "current", fingerprint: "input-a", toolchainFingerprint: "toolchain-a" },
    workspace: { selection: { status: "observed", digest: "selection-a" } },
    repository: { packages: [{ id: "contracts", name: "@example/contracts", policy: { allowedDependencies: ["@example/domain"] } }] },
    graph: {
      apiVersion: "monoatlas.workspace-graph/v1",
      status: "observed",
      nodes: [],
      edges: [{ path: "apps/storefront/src/index.ts", specifier: "@example/contracts", kind: "type", runtime: "unknown",
        status: "unknown", fromWorkspaceId: "storefront", toWorkspaceId: "contracts", provenance: "typescript-import" }],
      unknown: [{ path: "apps/storefront/src/index.ts", reason: "runtime mode unresolved" }],
      errors: [],
      packageContractFacts: { entries: [{ workspaceId: "contracts", key: ".", host: "browser", status: "resolved" }], declarationEntries: [], unknown: [], errors: [] },
    },
    server: { portsAndAdapters: { apiVersion: "monoatlas.ports-and-adapters/v1", status: "not-run", symbols: [], relations: [], unknown: [] } },
    ...overrides,
  };
}

type Draft<T> = T extends readonly unknown[] ? T : T extends object ? { -readonly [K in keyof T]: Draft<T[K]> } : T;
type Review = ReturnType<typeof readAnalysisReviewReport>;

function assertGraphs(review: Review): asserts review is Review & { graphs: NonNullable<Review["graphs"]> } {
  if (!review.graphs) throw new Error("Missing review graphs");
}

function expectSameReport<T>(actual: unknown, expected: T): asserts actual is T {
  expect(actual).toBe(expected);
}

function reviewConfig(): Draft<RepositoryModelConfig> {
  return readRepositoryConfiguration(repositoryModelConfig());
}

function systemConfig() {
  const config = reviewConfig();
  config.packages.contracts.contract = {
    kind: "contracts", distribution: "source",
    entries: { ".": { kind: "runtime", capabilities: ["browser", "node"], source: "src/index.ts" } },
  };
  const api = config.applications.api;
  const architecture = api.architecture;
  if (!architecture || !("modules" in architecture)) throw new Error("Missing API server architecture");
  architecture.fastify = createServerHttp(architecture);
  const system: Draft<RepositorySystemConfig> = {
    version: 1,
    contracts: { orders: { owner: "contracts", publicEntry: ".", version: "1.0.0",
      schemas: { order: { export: "OrderSchema", source: "packages/contracts/src/order.ts" } } } },
    operations: { "list-orders": { owner: "api", method: "GET", path: "/orders", source: "services/api/src/routes.ts",
      routeExport: "listOrders", contract: { id: "orders", responseStatuses: [200], schemas: { response: "OrderSchema" } } } },
    consumers: { storefront: { owner: "storefront", contract: "orders", publicEntry: ".", version: "1.0.0" } },
    artifacts: {}, environment: { keys: {} }, authentication: { applications: {}, routes: {} },
  };
  return { ...config, applications: { ...config.applications, api: { ...api, architecture } }, system };
}

describe("browser-safe repository review API", () => {
  it("accepts the analyzer's emitted analysis/v2 shape", async () => {
    const authored = repositoryModelConfig({ apps: [], packages: [], unmanaged: [], servers: [
      { id: "api", workspaceId: "api", root: "api", units: ["orders"] },
    ] });
    const config = { ...authored, model: resolveRepositoryModel(authored) };
    const owner = config.model.applications[0].owner;
    const inventory = { nodes: [{ id: "api", workspaceId: "api", owner, root: "api", managed: true }],
      files: [{ path: "api/src/main.ts", workspaceId: "api", owner }], excluded: [], issues: [] };
    const operations = { fingerprint: vi.fn(() => "stable"), discover: vi.fn(() => inventory),
      discoverProjects: vi.fn(() => ({ projects: [], errors: [] })),
      observe: vi.fn(() => ({ apiVersion: "monoatlas.workspace-graph/v1", nodes: inventory.nodes,
        edges: [], manifests: [], projects: [], errors: [], unknown: [], prerequisites: [] })),
      evaluate: vi.fn(() => []), runTools: vi.fn(() => Promise.resolve({ diagnostics: [], errors: [], execution: [] })),
      runClients: vi.fn(() => Promise.resolve({ diagnostics: [], errors: [], execution: [] })) };
    const emitted = await analyzeWorkspace(operations, { root: "/repo", config, command: "repo" });

    expect(readAnalysisReviewReport(emitted).validation.status).toBe("valid");
  });

  it("validates analysis/v2 and preserves its version, report, fingerprints, and distinct graph facts", () => {
    const input = report();
    const result = readAnalysisReviewReport(input, { expectedConfigFingerprint: "config-a", expectedInputRevision: "input-a" });

    expect(result.validation.status).toBe("valid");
    expectSameReport(result.report, input);
    expect(result.source).toMatchObject({ apiVersion: "monoatlas.analysis/v2", analyzerVersion: null,
      configFingerprint: "config-a", inputFingerprint: "input-a" });
    expect(result.freshness).toMatchObject({ status: "current", configuration: { status: "current" }, input: { status: "current" } });
    assertGraphs(result);
    expect(result.graphs.imports.edges[0]).toMatchObject({ kind: "type", runtime: "unknown", status: "unknown" });
    expect(result.graphs.imports.unknown).toHaveLength(1);
    expect(result.graphs.allowedDependencies.declarations[0]).toMatchObject({ status: "declared", allowedDependencies: ["@example/domain"] });
    expect(result.graphs.api.entries[0]).toMatchObject({ host: "browser" });
    expect(result.graphs.ports.status).toBe("not-run");
    expect(result.execution).toEqual({ status: "not-run" });
    expect(result.report.diagnostics.map(({ status }) => status)).toEqual(["disabled", "excepted"]);

    const cliJson = JSON.stringify(input);
    const imported = readAnalysisReviewReport(cliJson);
    expect(imported.original).toBe(cliJson);
    expect(imported.report).toEqual(input);
    const unrestricted = readAnalysisReviewReport(report({ repository: { packages: [{ id: "contracts", policy: { allowedDependencies: null } }] } }));
    expect(unrestricted.validation.status).toBe("valid");
    assertGraphs(unrestricted);
    expect(unrestricted.graphs.allowedDependencies.declarations[0].status).toBe("unrestricted");
    const recognized = readAnalysisReviewReport(report({ graph: { apiVersion: "monoatlas.workspace-graph/v1", adapterVersion: 1,
      nodes: [], edges: [], unknown: [], errors: [], packageContractFacts: { entries: [], declarationEntries: [], unknown: [], errors: [] } } }));
    assertGraphs(recognized);
    expect(recognized.graphs.imports.status).toBe("observed");
    expect(recognized.graphs.api.status).toBe("observed");
    expect(recognized.freshness.status).toBe("unknown");
  });

  it("marks mismatched fingerprints stale and absent revision evidence unknown", () => {
    const stale = readAnalysisReviewReport(report(), { expectedConfigFingerprint: "new-config", expectedInputRevision: "new-input" });
    expect(stale.freshness).toMatchObject({ status: "stale", configuration: { status: "stale" }, input: { status: "stale" } });

    const unknown = readAnalysisReviewReport(report({ freshness: { status: "unknown", fingerprint: null } }), {
      expectedConfigFingerprint: "config-a", expectedInputRevision: "input-a",
    });
    expect(unknown.freshness).toMatchObject({ status: "unknown", input: { status: "unknown" } });
    const unrevisioned = readAnalysisReviewReport(report({ freshness: { status: "current", fingerprint: "input-a" } }), {
      expectedConfigFingerprint: "config-a",
    });
    expect(unrevisioned.freshness).toMatchObject({ status: "unknown", input: { status: "unknown" } });
  });

  it("preserves disabled, excepted, not-run, unknown, and error evidence without folding it into imports", () => {
    const disabled = readAnalysisReviewReport(report({
      graph: { status: "error", nodes: [], edges: [], unknown: [], errors: [{ code: "read-error" }] },
      server: { portsAndAdapters: { status: "disabled", relations: [], unknown: [] } },
      system: { portsAndAdapters: { status: "excepted", relations: [], unknown: [] } },
    }));
    assertGraphs(disabled);
    expect(disabled.graphs.imports.status).toBe("error");
    expect(disabled.graphs.imports.errors).toEqual([{ code: "read-error" }]);
    expect(disabled.graphs.ports.status).toBe("disabled");

    const excepted = readAnalysisReviewReport(report({
      graph: { status: "not-run", nodes: [], edges: [], unknown: [], errors: [] },
      server: { portsAndAdapters: { status: "excepted", relations: [], unknown: [] } },
    }));
    assertGraphs(excepted);
    expect(excepted.graphs.imports.status).toBe("not-run");
    expect(excepted.graphs.ports.status).toBe("excepted");

    const portError = readAnalysisReviewReport(report({ server: { portsAndAdapters: {
      status: "observed", relations: [], errors: [{ message: "scan failed" }], unknown: [],
    } } }));
    assertGraphs(portError);
    expect(portError.graphs.ports.status).toBe("error");
    const noPortEvidence = readAnalysisReviewReport(report({ server: { portsAndAdapters: { relations: [], unknown: [] } } }));
    assertGraphs(noPortEvidence);
    expect(noPortEvidence.graphs.ports.status).toBe("unknown");
  });

  it("reports validation and analysis errors without discarding the source report", () => {
    const unsupported = { apiVersion: "monoatlas.analysis/v99", freshness: { status: "stale" } };
    const invalid = readAnalysisReviewReport(unsupported);
    expect(invalid.validation.status).toBe("invalid");
    expect(invalid.validation.issues[0].code).toBe("unsupported-version");
    expect(invalid.report).toBe(unsupported);
    expect(invalid.status).toBe("error");

    const analysisError = readAnalysisReviewReport(report({ status: "error", errors: [{ stage: "provider", message: "provider crash" }] }));
    expect(analysisError.validation.status).toBe("valid");
    expect(analysisError.status).toBe("error");
    expect(readAnalysisReviewReport("{").validation.issues[0].code).toBe("invalid-json");
    expect(readAnalysisReviewReport(report({ unknown: {} })).validation.status).toBe("invalid");
    expect(readAnalysisReviewReport(report({ limitations: "unstructured" })).validation.status).toBe("invalid");
    expect(readAnalysisReviewReport(report({ analyzerVersion: {} })).validation.status).toBe("invalid");
    const malformed = readAnalysisReviewReport({ apiVersion: "monoatlas.analysis/v2", diagnostics: [{ nope: true }], errors: [],
      configuration: { fingerprint: "x" }, graph: { edges: [] } });
    expect(malformed.validation.issues.map(({ code }) => code)).toEqual(expect.arrayContaining([
      "invalid-diagnostic", "invalid-graph-field",
    ]));
    const malformedPackage = readAnalysisReviewReport(report({ repository: { packages: [null] } }));
    expect(malformedPackage.validation.issues.map(({ code }) => code)).toContain("invalid-repository-package");
  });

  it("compares findings, policy, dependencies, declared package entries, and verification evidence", () => {
    const before = report({
      policy: { apiVersion: "monoatlas.analysis-policy/v1", status: "observed", controls: [
        { scope: { kind: "application", id: "storefront" }, ruleId: "RULE-A", enabled: true, severity: "error", exceptions: [] },
      ] },
      diagnostics: [{ ruleId: "RULE-A", message: "Use the public entry.", severity: "error",
        location: { file: "apps/storefront/src/index.ts", line: 2 }, evidence: { specifier: "@example/contracts/private" } }],
      graph: { apiVersion: "monoatlas.workspace-graph/v1", status: "observed", nodes: [], edges: [
        { path: "apps/storefront/src/index.ts", line: 2, specifier: "@example/contracts/private", kind: "value", status: "resolved", fromWorkspaceId: "storefront", toWorkspaceId: "contracts",
          fromOwner: { kind: "application", applicationId: "storefront" }, toOwner: { kind: "package", packageId: "contracts" } },
      ], unknown: [], errors: [], packageContractFacts: { entries: [{ workspaceId: "contracts", key: ".", host: "browser", status: "resolved" }], declarationEntries: [], unknown: [], errors: [] } },
      execution: { records: [{ executor: { provider: "monoatlas", rule: "workspace-graph" }, ruleId: "RULE-A", status: "completed",
        scope: { kind: "paths", paths: ["apps/storefront/src/index.ts"], coverage: "observed" } }] },
    });
    const after = report({
      configuration: { fingerprint: "config-b" },
      policy: { apiVersion: "monoatlas.analysis-policy/v1", status: "observed", controls: [
        { scope: { kind: "application", id: "storefront" }, ruleId: "RULE-A", enabled: false, severity: "error", exceptions: [] },
      ] },
      diagnostics: [],
      graph: { apiVersion: "monoatlas.workspace-graph/v1", status: "observed", nodes: [], edges: [], unknown: [], errors: [],
        packageContractFacts: { entries: [], declarationEntries: [], unknown: [], errors: [] } },
      execution: { records: [{ executor: { provider: "monoatlas", rule: "workspace-graph" }, ruleId: "RULE-A", status: "disabled",
        scope: { kind: "paths", paths: ["apps/storefront/src/index.ts"], coverage: "unknown" } }] },
    });
    const comparison = compareAnalysisReports(before, after);
    expect(comparison.status).toBe("changed");
    expect(comparison.findings.resolved).toHaveLength(1);
    expect(comparison.policyChanges.changed[0].after.enabled).toBe(false);
    expect(comparison.dependencies.resolved).toHaveLength(1);
    expect(comparison.publicContracts.resolved).toHaveLength(1);
    expect(comparison.publicContracts.typeSurface).toBe("not-provided");
    expect(comparison.verification.resolved).toHaveLength(1);
    expect(comparison.verification.introduced).toHaveLength(1);
  });

  it("qualifies disappearing findings without changing the raw diff", () => {
    const owner = { kind: "application", applicationId: "storefront" };
    const file = "apps/storefront/src/a.ts";
    const finding = { ruleId: "RULE-A", message: "Finding", location: { file }, evidence: { repositoryOwner: owner, ruleApplicationId: "application-a" } };
    const control = { scope: { kind: "application", id: "storefront" }, ruleId: "RULE-A", enabled: true, severity: "error", exceptions: [] };
    const execution = { records: [{ ruleId: "RULE-A", ruleApplicationId: "application-a", owner, status: "completed", scope: { kind: "paths", paths: [file], exceptions: [], coverage: "observed" } }] };
    const coverage = { repositoryExecutors: [], owners: [], excluded: [], selection: { digest: "selection-a", status: "observed" } };
    const common = { command: "check", scope: { full: true }, policy: { apiVersion: "monoatlas.analysis-policy/v1", controls: [control] }, execution, coverage };
    const before = report({ ...common, diagnostics: [finding] });
    const after = report({ ...common, diagnostics: [] });
    const fixed = compareAnalysisReports(before, after);
    expect(fixed.findings.resolved).toEqual([finding]);
    expect(fixed.findings.qualifications[0].status).toBe("removed-in-observed-scope");
    expect(compareAnalysisReports(before, after, { afterInputRevision: "other-revision" }).findings.qualifications[0].status).toBe("insufficient-evidence");
    const changed = compareAnalysisReports(before, report({ ...common, diagnostics: [], configuration: { fingerprint: "config-b" },
      freshness: { status: "stale", fingerprint: "input-b", toolchainFingerprint: "toolchain-a" },
      policy: { apiVersion: "monoatlas.analysis-policy/v1", controls: [{ ...control, enabled: false, exceptions: [file] }] } }));
    expect(changed.findings.qualifications[0].status).toBe("policy-or-control-changed");
    expect(changed.findings.qualifications[0].reasons.join(" ")).toContain("freshness");
    expect(changed.findings.qualifications[0].policyChanges).toHaveLength(1);
    expect(compareAnalysisReports(before, report({ ...common, diagnostics: [{ ...finding, message: "Changed" }] })).findings.qualifications[0].status).toBe("still-present");
    expect(compareAnalysisReports(before, report({ ...common, diagnostics: [], execution: { records: [] } })).findings.qualifications[0].status).toBe("insufficient-evidence");
    const wrongApplication = { records: [{ ...execution.records[0], ruleApplicationId: "other-application" }] };
    expect(compareAnalysisReports(before, report({ ...common, diagnostics: [], execution: wrongApplication })).findings.qualifications[0].status).toBe("insufficient-evidence");
    const excepted = { records: [{ ...execution.records[0], scope: { ...execution.records[0].scope, exceptions: [file] } }] };
    expect(compareAnalysisReports(before, report({ ...common, diagnostics: [], execution: excepted })).findings.qualifications[0].status).toBe("insufficient-evidence");
    expect(compareAnalysisReports(before, report({ diagnostics: [] })).findings.qualifications[0].status).toBe("insufficient-evidence");
  });

  it("marks directional finding changes uncertain when scope changes or analysis errors exist", () => {
    const before = report({ scope: { full: false, selectedWorkspaceIds: ["storefront"] }, diagnostics: [
      { ruleId: "RULE-A", message: "Finding", location: { file: "apps/storefront/src/a.ts" } },
    ] });
    const after = report({ scope: { full: false, selectedWorkspaceIds: ["contracts"] }, diagnostics: [],
      errors: [{ stage: "workspace-graph", message: "provider failed" }] });
    const comparison = compareAnalysisReports(before, after);
    expect(comparison.findings.status).toBe("partial");
    expect(comparison.findings.uncertain).toEqual({ introduced: 0, resolved: 1 });
    expect(comparison.limitations.join(" ")).toContain("lack matching analysis scopes");
    expect(comparison.limitations.join(" ")).toContain("contains errors");
  });

  it("marks directional findings uncertain when an older report lacks repository selection evidence", () => {
    const before = report({ diagnostics: [{ ruleId: "RULE-A", message: "Finding", location: { file: "src/a.ts" } }] });
    const after = report({ diagnostics: [], workspace: undefined });
    const comparison = compareAnalysisReports(before, after);
    expect(comparison.findings.status).toBe("partial");
    expect(comparison.findings.uncertain.resolved).toBe(1);
    expect(comparison.limitations.join(" ")).toContain("repository selection evidence");
  });

  it("ignores line-only movement and does not infer policy removal from missing snapshots", () => {
    const finding = { ruleId: "RULE-A", message: "Finding", severity: "warning", evidence: { target: "x" } };
    const before = report({ diagnostics: [{ ...finding, location: { file: "src/module.ts", line: 4 } }] });
    const after = report({ diagnostics: [{ ...finding, location: { file: "src/module.ts", line: 9 } }], configuration: { fingerprint: "config-b" } });
    const comparison = compareAnalysisReports(before, after);
    expect(comparison.findings.unchangedCount).toBe(1);
    expect(comparison.findings.changed).toEqual([]);
    expect(comparison.policyChanges.status).toBe("unavailable");
    expect(comparison.policyChanges.changed).toEqual([]);
    expect(comparison.policyChanges.configurationChanged).toBe(true);
  });

  it("treats a diagnostic moving between files as a resolved and introduced pair", () => {
    const finding = { ruleId: "RULE-A", message: "Finding", evidence: { target: "x" } };
    const comparison = compareAnalysisReports(
      report({ diagnostics: [{ ...finding, location: { file: "src/old.ts" } }] }),
      report({ diagnostics: [{ ...finding, location: { file: "src/new.ts" } }] }),
    );
    expect(comparison.findings.resolved).toHaveLength(1);
    expect(comparison.findings.introduced).toHaveLength(1);
  });

  it("ignores line and column movement in findings and imports while matching execution by its actual scope", () => {
    const coverage = (description: string) => ({ apiVersion: "monoatlas.workspace-coverage/v1", repoWide: true,
      repositoryExecutors: [{ executor: { provider: "monoatlas", rule: "workspace-graph" }, ruleId: "DEPS-003", owner: "repository",
        status: "completed", scope: { kind: "paths", paths: ["src/module.ts"], exceptions: [], coverage: "observed", description } }],
      owners: [{ owner: { kind: "application", applicationId: "storefront" }, workspaceId: "storefront", selected: true, status: "selected",
        declared: ["src/module.ts"], records: [] }], excluded: [], description: `Coverage narrative ${description}` });
    const diagnostic = (line: number) => ({ ruleId: "RULE-A", message: "Finding", severity: "warning",
      location: { file: "src/module.ts", line, column: 4 }, evidence: { path: "src/module.ts", line, column: 4, details: "stable evidence" } });
    const edge = (line: number) => ({ path: "src/module.ts", line, column: 1, specifier: "@example/contracts", kind: "type", status: "resolved",
      fromWorkspaceId: "storefront", toWorkspaceId: "contracts", fromOwner: { kind: "application", applicationId: "storefront" },
      toOwner: { kind: "package", packageId: "contracts" } });
    const execution = (description: string) => ({ executor: { provider: "monoatlas", integration: "native", rule: "workspace-graph" },
      ruleId: "DEPS-003", owner: { kind: "application", applicationId: "storefront" }, status: "completed",
      scope: { kind: "paths", paths: ["src/module.ts"], exceptions: [], coverage: "observed", description } });
    const common = { command: "check", scope: { full: true }, freshness: { status: "current", fingerprint: "input", toolchainFingerprint: "toolchain-a" } };
    const before = report({ ...common, diagnostics: [diagnostic(4)], coverage: coverage("0 finding(s) emitted"),
      graph: { apiVersion: "monoatlas.workspace-graph/v1", adapterVersion: 1, status: "observed", nodes: [], edges: [edge(4)], unknown: [], errors: [] },
      execution: { records: [execution("0 finding(s) emitted")] } });
    const after = report({ ...common, diagnostics: [diagnostic(9)], coverage: coverage("2 finding(s) emitted"),
      graph: { apiVersion: "monoatlas.workspace-graph/v1", adapterVersion: 1, status: "observed", nodes: [], edges: [edge(9)], unknown: [], errors: [] },
      execution: { records: [execution("2 finding(s) emitted")] } });

    const comparison = compareAnalysisReports(before, after);
    expect(comparison.findings.unchangedCount).toBe(1);
    expect(comparison.findings.introduced).toEqual([]);
    expect(comparison.findings.resolved).toEqual([]);
    expect(comparison.dependencies.unchangedCount).toBe(1);
    expect(comparison.dependencies.changed).toEqual([]);
    expect(comparison.verification.unchangedCount).toBe(1);
    expect(comparison.verification.changed).toEqual([]);
    expect(comparison.findings.status).toBe("comparable");
    const changed = compareAnalysisReports({ ...before, toolchain: { analyzer: { sourceFingerprint: "a" } } },
      { ...after, toolchain: { analyzer: { sourceFingerprint: "b" } } });
    expect(changed.findings.status).toBe("partial");
    expect(changed.limitations.join(" ")).toContain("source fingerprint changed");
    expect(changed.verification.completedRulePaths).toEqual({ sharedCount: 1, addedCount: 0, lost: [] });
  });

  it("counts unique completed rule/path pairs across scope changes without upgrading findings", () => {
    const record = (ruleId: string, paths: string[], status = "completed") => ({ ruleId, status, scope: { kind: "paths", paths } });
    const before = report({ root: "/old", execution: { records: [
      record("RULE-A", ["/old/src/a.ts", "src/b.ts"]), record("RULE-A", ["src/a.ts"]),
      record("RULE-B", ["src/a.ts"]), record("RULE-C", ["src/c.ts"], "unknown"),
    ] } });
    const after = report({ execution: { records: [
      record("RULE-A", ["src\\a.ts", "src/c.ts"]), record("RULE-A", ["src/b.ts"], "failed"),
    ] } });
    const comparison = compareAnalysisReports(before, after);
    expect(comparison.verification.completedRulePaths).toEqual({ sharedCount: 1, addedCount: 1,
      lost: [{ ruleId: "RULE-A", path: "src/b.ts" }, { ruleId: "RULE-B", path: "src/a.ts" }] });
    expect(comparison.findings.status).toBe("partial");
    expect(compareAnalysisReports(before, report()).verification.completedRulePaths).toBeUndefined();
  });

  it("compares only explicitly attributed owner evidence and exposes unbound paths", () => {
    const owner = { kind: "application", applicationId: "storefront" };
    const other = { kind: "package", packageId: "contracts" };
    const record = (owner: unknown, paths: string[]) => ({ owner, ruleId: "RULE-A", status: "completed", scope: { kind: "paths", paths } });
    const before = report({ execution: { records: [record(owner, ["src/a.ts", "src/b.ts"]), record(undefined, ["src/c.ts"])] } });
    const after = report({ execution: { records: [record(owner, ["src/a.ts", "src/d.ts"]), record(other, ["src/b.ts"]), record(undefined, ["src/e.ts"])] } });
    const result = compareAnalysisReports(before, after);
    expect(result.verification.completedRulePathsByOwner).toEqual({ owners: [
      { owner, sharedCount: 1, addedCount: 1, lostCount: 1, unknownExecution: { before: 0, after: 0 }, unknownBindings: { before: null, after: null } },
      { owner: other, sharedCount: 0, addedCount: 1, lostCount: 0, unknownExecution: { before: 0, after: 0 }, unknownBindings: { before: null, after: null } },
    ], unbound: { before: 1, after: 1 }, unboundUnknownExecution: { before: 0, after: 0 },
      unboundUnknownBindings: { before: null, after: null } });
    expect(result.findings.status).toBe("partial");
  });

  it("groups testing owner references with their structured owners across workspace moves", () => {
    const owner = { kind: "package", packageId: "domain", workspaceId: "lib" };
    const record = (owner: unknown, status = "completed") => ({ owner, ruleId: "RULE-A", status, scope: { kind: "paths", paths: ["src/item.ts"] } });
    const before = report({ execution: { records: [record("package:domain"), record("package:domain", "unknown"), record({ ...owner, workspaceId: "old" })] } });
    const after = report({ execution: { records: [record(owner), record("package:domain"), record("unknown:domain")] } });
    expect(compareAnalysisReports(before, after).verification.completedRulePathsByOwner).toMatchObject({
      owners: [{ owner, sharedCount: 1, addedCount: 0, lostCount: 0, unknownExecution: { before: 1, after: 0 } }],
      unbound: { before: 0, after: 1 },
    });
  });

  it("keeps features within one package distinct and leaves unfamiliar owner kinds unbound", () => {
    const record = (owner: unknown) => ({ owner, ruleId: "RULE-A", status: "completed", scope: { kind: "paths", paths: ["src/item.ts"] } });
    const orders = { kind: "package", packageId: "domain", workspaceId: "domain", feature: "orders" };
    const billing = { ...orders, feature: "billing" };
    const before = report({ execution: { records: [record(orders), record({ kind: "constructor" })] } });
    const after = report({ execution: { records: [record(billing)] } });
    expect(compareAnalysisReports(before, after).verification.completedRulePathsByOwner).toMatchObject({
      owners: [{ owner: billing, sharedCount: 0, addedCount: 1 }, { owner: orders, sharedCount: 0, lostCount: 1 }],
      unbound: { before: 1, after: 0 },
    });
  });

  it("reports explicit unknown execution and port bindings by repository and technical owner", () => {
    const technical = { kind: "technical", technicalId: "tools", workspaceId: "tooling" };
    const repository = { kind: "repository" };
    const unknown = (owner: unknown) => ({ owner, ruleId: "RULE-A", status: "unknown", scope: { kind: "paths", paths: [], coverage: "unknown" } });
    const graph = (bindings: unknown[]) => ({ portsAndAdapters: { status: "observed", bindings } });
    const before = report({ execution: { records: [unknown(technical), unknown(undefined)] },
      server: graph([{ status: "unknown", repositoryOwner: technical }, { status: "unknown" }]) });
    const after = report({ execution: { records: [unknown(repository), unknown(technical), unknown(technical)] },
      server: graph([{ status: "bound", repositoryOwner: technical }, { status: "unknown", repositoryOwner: repository }]) });
    const result = compareAnalysisReports(before, after).verification.completedRulePathsByOwner!;
    expect(result.owners).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: technical, unknownExecution: { before: 1, after: 2 }, unknownBindings: { before: 1, after: 0 } }),
      expect.objectContaining({ owner: repository, unknownExecution: { before: 0, after: 1 }, unknownBindings: { before: 0, after: 1 } }),
    ]));
    expect(result.unboundUnknownExecution).toEqual({ before: 1, after: 0 });
    expect(result.unboundUnknownBindings).toEqual({ before: 1, after: 0 });
  });

  it("marks directional changes uncertain for changed or missing toolchain fingerprints", () => {
    const diagnostic = { ruleId: "RULE-A", message: "Finding", location: { file: "src/a.ts" } };
    const common = { command: "check", scope: { full: true }, coverage: { repositoryExecutors: [], owners: [], excluded: [] } };
    const make = (fingerprint: string | undefined, diagnostics: unknown[]) => report({ ...common, diagnostics,
      freshness: { status: "current", fingerprint: "input", toolchainFingerprint: fingerprint } });
    const before = make("tools-a", [diagnostic]);
    expect(compareAnalysisReports(before, make("tools-a", [])).findings.status).toBe("comparable");
    for (const fingerprint of ["tools-b", undefined]) {
      const result = compareAnalysisReports(before, make(fingerprint, []));
      expect(result.findings.status).toBe("partial");
      expect(result.findings.uncertain.resolved).toBe(1);
      expect(result.limitations.join(" ")).toContain("Toolchain fingerprint changed or is unavailable");
    }
  });

  it("distinguishes recorded version and installation location changes", () => {
    const make = (version: string, manifest: string, fingerprint: string) => report({
      toolchain: { providers: [{ name: "eslint", version, manifest, resolvedFrom: manifest }] },
      freshness: { status: "current", fingerprint: "input", toolchainFingerprint: fingerprint },
    });
    const before = make("1", "/one", "a");
    expect(compareAnalysisReports(before, make("2", "/one", "b")).freshness.toolchain)
      .toEqual({ status: "changed", versionsChanged: true, locationsChanged: false });
    expect(compareAnalysisReports(before, make("1", "/two", "b")).freshness.toolchain)
      .toEqual({ status: "changed", versionsChanged: false, locationsChanged: true });
  });

  it("returns validation details for invalid analysis reports", () => {
    const comparison = compareAnalysisReports("{", report());
    expect(comparison.status).toBe("invalid");
    expect(comparison.validation.before[0].code).toBe("invalid-json");
    const malformedPolicy = readAnalysisReviewReport(report({ policy: { apiVersion: "monoatlas.analysis-policy/v1", controls: [{ ruleId: "RULE-A" }] } }));
    expect(malformedPolicy.validation.issues.map(({ code }) => code)).toContain("invalid-policy-control");
    const malformedExecution = readAnalysisReviewReport(report({ execution: { records: [null] } }));
    expect(malformedExecution.validation.issues.map(({ code }) => code)).toContain("invalid-execution-record");
    const malformedDiagnosticComparison = compareAnalysisReports(report({ diagnostics: [null] }), report());
    expect(malformedDiagnosticComparison.status).toBe("invalid");
    expect(malformedDiagnosticComparison.validation.before.map(({ code }) => code)).toContain("invalid-diagnostic");
    const malformedExecutionComparison = compareAnalysisReports(report({ execution: { records: [null] } }), report());
    expect(malformedExecutionComparison.status).toBe("invalid");
    expect(malformedExecutionComparison.validation.before.map(({ code }) => code)).toContain("invalid-execution-record");
  });

  it("marks finding changes partial when input freshness is stale or coverage is absent", () => {
    const complete = report({ command: "check", scope: { full: true }, coverage: { status: "observed" },
      diagnostics: [{ ruleId: "RULE-A", message: "Finding" }] });
    const stale = report({ command: "check", scope: { full: true }, coverage: { status: "observed" },
      freshness: { status: "stale", fingerprint: "input-old" }, diagnostics: [] });
    const staleComparison = compareAnalysisReports(complete, stale);
    expect(staleComparison.findings.status).toBe("partial");
    expect(staleComparison.limitations.join(" ")).toContain("lack current input freshness");

    const withoutCoverage = report({ command: "check", scope: { full: true }, coverage: null, diagnostics: [] });
    expect(compareAnalysisReports(complete, withoutCoverage).findings.status).toBe("partial");
  });

  it("projects only declared design relations without implying observed imports or execution", () => {
    const graphs = getRepositoryDesignGraphs(systemConfig());
    expect(graphs.imports).toEqual({ status: "not-run", edges: [], unknown: [], provenance: null });
    expect(graphs.allowedDependencies.status).toBe("declared");
    expect(graphs.ports.status).toBe("not-run");
    expect(graphs.ports.unitGraphs.length).toBeGreaterThan(0);
    expect(graphs.api.nodes.map(({ kind }) => kind)).toEqual(expect.arrayContaining(["contract", "operation", "consumer"]));
    expect(graphs.api.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "operation-contract", source: "operation:list-orders", target: "contract:orders" }),
      expect.objectContaining({ kind: "consumer-contract", source: "consumer:storefront", target: "contract:orders" }),
    ]));
    expect(graphs.execution).toEqual({ status: "not-run" });
  });

  it("compares repository designs and reports observed consumers only when their graphs are supplied", () => {
    const before = reviewConfig();
    const after = structuredClone(before);
    after.packages.contracts.policy.enabled = false;
    const beforeDesign = createRepositoryDesign(before);
    const afterDesign = createRepositoryDesign(after);
    const result = compareRepositoryDesigns(beforeDesign, afterDesign, {
      beforeReport: report({ configuration: { fingerprint: beforeDesign.fingerprint } }),
      afterReport: report({ configuration: { fingerprint: afterDesign.fingerprint } }),
    });

    expect(result.status).toBe("changed");
    expect(result.changes).toEqual(expect.arrayContaining([expect.objectContaining({ id: "package:contracts" })]));
    expect(result.affectedOwners).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "package", id: "contracts" })]));
    expect(result.consumers.before.status).toBe("unknown");
    expect(result.consumers.before.edges[0]).toMatchObject({ toWorkspaceId: "contracts", provenance: "analysis.graph.edges" });
    expect(result.execution).toEqual({ status: "not-run" });
    expect(result.manualTasks.length).toBeGreaterThan(0);

    const withoutGraphs = compareRepositoryDesigns(before, after);
    expect(withoutGraphs.consumers.before.status).toBe("unknown");
    expect(withoutGraphs.manualTasks.some(({ reason }) => reason.includes("Import graphs were not supplied"))).toBe(true);
  });

  it("tracks system contract consumers and unit and role changes by their declared owners", () => {
    const before = systemConfig();
    const after = structuredClone(before);
    after.system.contracts.orders.version = "2.0.0";
    after.applications.api.architecture.modules.orders.portsAndAdapters = false;
    delete after.applications.api.architecture.modules.orders.portsAndAdaptersLayout;
    after.applications.api.architecture.layers.domain = "core";
    const result = compareRepositoryDesigns(before, after);

    expect(result.changes.map(({ id }) => id)).toEqual(expect.arrayContaining([
      "system:contract:orders", "business-unit:api:orders", "role:application:api:domain",
    ]));
    expect(result.systemImpact.before.operations).toEqual([expect.objectContaining({ id: "list-orders", contractId: "orders" })]);
    expect(result.systemImpact.after.consumers).toEqual([expect.objectContaining({ id: "storefront", contractId: "orders" })]);
    expect(result.affectedOwners).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "package", id: "contracts" }),
      expect.objectContaining({ kind: "application", id: "api" }),
      expect.objectContaining({ kind: "application", id: "storefront" }),
      expect.objectContaining({ kind: "business-unit", id: "api/orders" }),
    ]));
    const operationChange = structuredClone(before);
    operationChange.system.operations["list-orders"].path = "/v2/orders";
    const operationImpact = compareRepositoryDesigns(before, operationChange);
    expect(operationImpact.systemImpact.after.consumers).toEqual([expect.objectContaining({ id: "storefront", contractId: "orders" })]);
    expect(operationImpact.affectedOwners).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "application", id: "storefront" })]));
  });

  it("tracks artifacts, environment keys, and authentication changes and gates consumers on matching reports", () => {
    const before = systemConfig();
    before.system.artifacts["schema-bundle"] = { owner: { kind: "package", id: "contracts" }, path: "packages/contracts/dist/schema.json",
      sources: ["packages/contracts/src/order.ts"], sourceFingerprint: `sha256:${"a".repeat(64)}` };
    before.system.environment.keys.PUBLIC_API = { classification: "public", browserExports: ["storefront"], browserUses: [] };
    before.system.authentication.applications.api = { active: true };
    before.system.authentication.routes["list-orders"] = { access: "authenticated" };
    const after = structuredClone(before);
    after.system.artifacts["schema-bundle"].sourceFingerprint = `sha256:${"b".repeat(64)}`;
    after.system.environment.keys.PUBLIC_API.classification = "private";
    after.system.authentication.applications.api.active = false;
    after.system.authentication.routes["list-orders"].access = "role-based";
    const beforeModel = resolveRepositoryModel(before);
    const afterModel = resolveRepositoryModel(after);
    const matchingReport = (fingerprint: string) => report({ configuration: { fingerprint } });
    const matched = compareRepositoryDesigns(before, after, {
      beforeReport: matchingReport(beforeModel.fingerprint), afterReport: matchingReport(afterModel.fingerprint),
    });

    expect(matched.changes.map(({ id }) => id)).toEqual(expect.arrayContaining([
      "system:artifact:schema-bundle", "system:environment:PUBLIC_API",
      "system:authentication-application:api", "system:authentication-route:list-orders",
    ]));
    expect(matched.changes.find(({ id }) => id === "system:environment:PUBLIC_API")?.workspaceIds).toContain("storefront");
    expect(matched.consumers.before.edges).toHaveLength(1);
    expect(matched.affectedOwners).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "application", id: "storefront" }),
      expect.objectContaining({ kind: "application", id: "api" }),
    ]));

    const mismatched = compareRepositoryDesigns(before, after, {
      beforeReport: matchingReport("wrong-before"), afterReport: matchingReport(afterModel.fingerprint),
    });
    expect(mismatched.consumers.before).toEqual({ status: "unknown", edges: [] });
    const stale = compareRepositoryDesigns(before, after, {
      beforeReport: matchingReport(beforeModel.fingerprint),
      afterReport: report({ configuration: { fingerprint: afterModel.fingerprint }, freshness: { status: "stale", fingerprint: "input" } }),
    });
    expect(stale.consumers.after.status).toBe("stale");
    const unchanged = compareRepositoryDesigns(before, before);
    expect(unchanged.status).toBe("unchanged");
    expect(unchanged.manualTasks).toEqual([]);
  });

  it("maps workspace and tooling changes to affected workspace consumers", () => {
    const before = reviewConfig();
    const after = structuredClone(before);
    after.workspaces.contracts.root = "packages/contracts-next";
    after.workspaces.contracts.manifest = "packages/contracts-next/package.json";
    const afterModel = resolveRepositoryModel(after);
    const edge = { path: "apps/storefront/src/index.ts", specifier: "@example/contracts", kind: "value", runtime: "value",
      status: "resolved", fromWorkspaceId: "storefront", toWorkspaceId: "contracts" };
    const reportFor = (fingerprint: string) => report({ configuration: { fingerprint }, graph: {
      apiVersion: "monoatlas.workspace-graph/v1", status: "observed", nodes: [], edges: [edge], unknown: [], errors: [],
    } });
    const rootChange = compareRepositoryDesigns(before, after, {
      beforeReport: reportFor(resolveRepositoryModel(before).fingerprint), afterReport: reportFor(afterModel.fingerprint),
    });
    expect(rootChange.changes.find(({ id }) => id === "repository")?.workspaceIds).toContain("contracts");
    expect(rootChange.consumers.before.edges).toHaveLength(1);
    expect(rootChange.consumers.before.status).toBe("unknown");
    const currentRootChange = compareRepositoryDesigns(before, after, {
      beforeReport: reportFor(resolveRepositoryModel(before).fingerprint), afterReport: reportFor(afterModel.fingerprint),
      beforeInputRevision: "input-a", afterInputRevision: "input-a",
    });
    expect(currentRootChange.consumers.before.status).toBe("observed");
    expect(currentRootChange.consumers.before.edges).toHaveLength(1);

    const toolingAfter = structuredClone(before);
    toolingAfter.tooling.rules = { "DEPS-003": false };
    const toolingModel = resolveRepositoryModel(toolingAfter);
    const toolingChange = compareRepositoryDesigns(before, toolingAfter, {
      beforeReport: reportFor(resolveRepositoryModel(before).fingerprint), afterReport: reportFor(toolingModel.fingerprint),
      beforeInputRevision: "input-a", afterInputRevision: "input-a",
    });
    expect(toolingChange.changes.find(({ id }) => id === "repository")?.workspaceIds).toEqual(expect.arrayContaining(Object.keys(before.workspaces)));
    expect(toolingChange.consumers.after.edges).toHaveLength(1);
    expect(toolingChange.consumers.after.status).toBe("observed");
  });
});
