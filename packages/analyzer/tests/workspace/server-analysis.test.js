import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ effectFacts: null, evaluation: null, portGraph: null }));

vi.mock("#src/domain/architecture/server-boundary-contract.js", () => ({
  serverRuleIds: ["BOUNDARY-001"],
  serverRuleApplications: vi.fn(() => [{ ruleId: "BOUNDARY-001", paths: ["api/src/modules/orders/domain"],
    activation: "domain", repositoryOwner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" },
    repositoryScope: { kind: "business-unit", applicationId: "api", unitId: "orders" } },
  { ruleId: "BOUNDARY-002", paths: ["api/src/modules/orders/presentation"], activation: "presentation",
    repositoryOwner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" },
    repositoryScope: { kind: "business-unit", applicationId: "api", unitId: "orders" } },
  { ruleId: "BOUNDARY-040", paths: ["api/src/modules/orders/presentation"], activation: "ports-and-adapters",
    repositoryOwner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" },
    repositoryScope: { kind: "business-unit", applicationId: "api", unitId: "orders" } },
  { ruleId: "BOUNDARY-007", paths: ["api/src/modules/orders/domain"], activation: "module-layered",
    repositoryOwner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" },
    repositoryScope: { kind: "business-unit", applicationId: "api", unitId: "orders" } }]),
  evaluateServerArchitecture: vi.fn(() => state.evaluation),
}));
vi.mock("#src/domain/architecture/server-architecture.js", () => ({ serverPortBoundaryContexts: vi.fn(() => [
  { applicationId: "api", unitId: "orders", workspaceId: "api", boundaries: [] },
]) }));
vi.mock("#src/infrastructure/repository/server-effect-facts.js", () => ({ collectServerEffectFacts: vi.fn(() => state.effectFacts) }));
vi.mock("#src/infrastructure/repository/port-adapter-facts.js", () => ({ collectServerPortAdapterFacts: vi.fn(() => state.portGraph) }));

import { evaluateServerArchitecture } from "../../src/domain/architecture/server-boundary-contract.js";
import { runWorkspaceServerAnalysis } from "../../src/composition/workspace-server-analysis.js";

function input({ rules = {}, command = "repo", eslintArgs = [], files, ignores = [], edges = [], unknown = [] } = {}) {
  const application = { id: "api", workspaceId: "api", root: "api", profile: { id: "node-server" },
    owner: { kind: "application", applicationId: "api", workspaceId: "api" },
    paths: { source: "api/src", tests: "api/tests" }, architecture: { directories: { tests: "tests" } },
    roles: { domain: "domain" }, units: [{ id: "orders", path: "api/src/modules/orders", owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" } }],
    rules };
  return { root: "/repo", config: { model: { applications: [application] }, tooling: { rules: {}, ignores } },
    inventory: { files: files ?? [{ path: "api/src/modules/orders/domain/model.ts", workspaceId: "api",
      owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" } }] },
    graph: { edges, unknown }, command, eslintArgs };
}

describe("workspace server analysis dispatch", () => {
  beforeEach(() => {
    state.effectFacts = { effects: [], unknown: [], errors: [] };
    state.portGraph = { apiVersion: "repoatlas.ports-and-adapters/v1", status: "observed", boundaries: [], symbols: [], relations: [], adapterPoints: [], unknown: [] };
    state.evaluation = { findings: [{ ruleId: "BOUNDARY-001", path: "api/src/modules/orders/domain/model.ts",
      line: 4, column: 2, details: "Domain imports an application module." },
    { ruleId: "BOUNDARY-007", path: "api/src/modules/orders/domain/model.ts", line: 5,
      details: "Cross-module import needs a public entrypoint.", templateData: { entrypoint: "api/src/modules/orders/index.ts" } }], unknown: [] };
  });

  it("dispatches owned source, maps findings, and respects per-rule disable controls", () => {
    const selected = runWorkspaceServerAnalysis(input());
    expect(selected.diagnostics.map(({ ruleId, location }) => [ruleId, location.file, location.line])).toEqual([
      ["BOUNDARY-001", "api/src/modules/orders/domain/model.ts", 4],
      ["BOUNDARY-007", "api/src/modules/orders/domain/model.ts", 5],
    ]);
    expect(selected.execution[0]).toMatchObject({ ruleId: "BOUNDARY-001", status: "completed", owner: { kind: "business-unit" } });
    const templatedMessage = selected.diagnostics.find(({ ruleId }) => ruleId === "BOUNDARY-007").message;
    expect(templatedMessage).toContain("api/src/modules/orders/index.ts");
    expect(templatedMessage).not.toContain("{{entrypoint}}");
    expect(selected.server.portsAndAdapters.status).toBe("observed");

    const disabled = runWorkspaceServerAnalysis(input({ rules: { "BOUNDARY-001": false } }));
    expect(disabled.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-007"]);
    expect(disabled.execution[0].status).toBe("disabled");
  });

  it("records source parser errors as failures and skips the stage for eslint-only", () => {
    state.effectFacts = { effects: [], unknown: [], errors: [{ stage: "server-architecture", field: "api/src/modules/orders/domain/model.ts", message: "Could not parse source." }] };
    const failed = runWorkspaceServerAnalysis(input());
    expect(failed.errors).toHaveLength(1);
    expect(failed.execution[0].status).toBe("failed");

    const skipped = runWorkspaceServerAnalysis(input({ command: "lint", eslintArgs: ["--eslint-only"] }));
    expect(skipped.diagnostics).toEqual([]);
    expect(skipped.server.portsAndAdapters.status).toBe("not-run");
    expect(skipped.execution[0].status).toBe("not-selected");
  });

  it("limits observed scope to eligible files and excludes ignored imports from evaluation", () => {
    const imported = "api/src/modules/orders/domain/ignored.ts";
    const kept = "api/src/modules/orders/domain/model.ts";
    const result = runWorkspaceServerAnalysis(input({
      ignores: [imported],
      files: [kept, imported].map((path) => ({ path, workspaceId: "api",
        owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" } })),
      edges: [{ path: kept, to: "api/src/modules/orders/application/service.ts" },
        { path: imported, to: "api/src/modules/orders/application/ignored.ts" }],
    }));
    expect(result.execution[0].scope.paths).toEqual([kept]);
    expect(evaluateServerArchitecture.mock.calls.at(-1)[0].graph.edges.map(({ path }) => path)).toEqual([kept]);
  });

  it("marks applications with no owned source as unknown without claiming observed coverage", () => {
    const result = runWorkspaceServerAnalysis(input({ files: [] }));
    expect(result.execution[0]).toMatchObject({ status: "unknown", scope: { paths: [], coverage: "unknown" } });
    expect(result.server.applications[0].status).toBe("unknown");
    expect(result.unknown).toContainEqual(expect.objectContaining({ reason: "no-owned-server-source-files" }));
  });

  it("keeps file-scoped uncertainty on the matching rule application", () => {
    const domain = "api/src/modules/orders/domain/model.ts";
    const presentation = "api/src/modules/orders/presentation/page.ts";
    const result = runWorkspaceServerAnalysis(input({
      files: [domain, presentation].map((path) => ({ path, workspaceId: "api",
        owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" } })),
      unknown: [{ path: domain, workspaceId: "api", reason: "unresolved-import" }],
    }));
    expect(result.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001").status).toBe("unknown");
    expect(result.execution.find(({ ruleId }) => ruleId === "BOUNDARY-002").status).toBe("completed");
  });

  it("keeps port-adapter unknowns with their owning module and matching rule", () => {
    const presentation = "api/src/modules/orders/presentation/page.ts";
    state.portGraph.unknown = [{ file: presentation, reason: "unsupported-wrapper",
      repositoryOwner: { applicationId: "api", unitId: "billing", workspaceId: "api" } }];
    const result = runWorkspaceServerAnalysis(input({ files: [presentation].map((path) => ({ path, workspaceId: "api",
      owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" } })) }));
    expect(result.execution.find(({ ruleId }) => ruleId === "BOUNDARY-040").status).toBe("completed");
  });
});
