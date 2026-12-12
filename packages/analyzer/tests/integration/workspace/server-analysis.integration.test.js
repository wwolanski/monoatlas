/*
 * @scenario-id monoatlas-analyzer-workspace-server-analysis
 * @targets package:analyzer
 * @scenario dispatches owned source, maps findings, and respects per-rule disable controls
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: dispatches owned source, maps findings, and respects per-rule disable controls
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ effectFacts: null, evaluation: null, portGraph: null }));

vi.mock("#src/features/architecture/domain/server-boundary-contract.js", () => ({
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
  { ruleId: "BOUNDARY-063", paths: ["api/src/modules/orders/composition"], activation: "ports-and-adapters",
    repositoryOwner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" },
    repositoryScope: { kind: "business-unit", applicationId: "api", unitId: "orders" } },
  { ruleId: "BOUNDARY-007", paths: ["api/src/modules/orders/domain"], activation: "module-layered",
    repositoryOwner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" },
    repositoryScope: { kind: "business-unit", applicationId: "api", unitId: "orders" } }]),
  evaluateServerArchitecture: vi.fn(() => state.evaluation),
}));
vi.mock("#src/features/architecture/domain/server-architecture.js", async (importOriginal) => ({
  ...await importOriginal(),
  serverPortBoundaryContexts: vi.fn(() => [
    { applicationId: "api", unitId: "orders", workspaceId: "api", boundaries: [] },
  ]),
}));
vi.mock("#src/features/analysis/infrastructure/adapters/out/eslint/server-effect-facts.js", () => ({ collectServerEffectFacts: vi.fn(() => state.effectFacts) }));
vi.mock("#src/features/repository/infrastructure/adapters/out/port-adapter-facts.js", async (importOriginal) => ({
  ...await importOriginal(), collectServerPortAdapterFacts: vi.fn(() => state.portGraph),
}));

import { runWorkspaceServerAnalysis } from "../../../src/features/analysis/composition/workspace-server-analysis.js";
import { collectServerEffectFacts } from "../../../src/features/analysis/infrastructure/adapters/out/eslint/server-effect-facts.js";
import { evaluateServerArchitecture } from "../../../src/features/architecture/domain/server-boundary-contract.js";

function input({ root = "/repo", rules = {}, command = "repo", eslintArgs = [], files, ignores = [], edges = [], unknown = [] } = {}) {
  const application = { id: "api", workspaceId: "api", root: "api", profile: { id: "node-server" },
    owner: { kind: "application", applicationId: "api", workspaceId: "api" },
    paths: { source: "api/src", tests: "api/tests" }, architecture: { directories: { tests: "tests" } },
    roles: { domain: "domain" }, units: [{ id: "orders", path: "api/src/modules/orders", owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" } }],
    rules };
  return { root, config: { model: { applications: [application] }, tooling: { rules: {
    "TYPE-001": false, "TYPE-003": false, "TYPE-004": false,
  }, ignores } },
    inventory: { files: files ?? [{ path: "api/src/modules/orders/domain/model.ts", workspaceId: "api",
      owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" } }] },
    graph: { edges, unknown }, command, eslintArgs };
}

describe("workspace server analysis dispatch", () => {
  beforeEach(() => {
    state.effectFacts = { effects: [], unknown: [], errors: [] };
    state.portGraph = { apiVersion: "monoatlas.ports-and-adapters/v1", status: "observed", boundaries: [], symbols: [], relations: [], adapterPoints: [], unknown: [] };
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
    expect(selected.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001")).toMatchObject({ status: "completed", owner: { kind: "business-unit" } });
    const templatedMessage = selected.diagnostics.find(({ ruleId }) => ruleId === "BOUNDARY-007").message;
    expect(templatedMessage).toContain("api/src/modules/orders/index.ts");
    expect(templatedMessage).not.toContain("{{entrypoint}}");
    expect(selected.server.portsAndAdapters.status).toBe("observed");

    const disabled = runWorkspaceServerAnalysis(input({ rules: { "BOUNDARY-001": false } }));
    expect(disabled.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-007"]);
    expect(disabled.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001").status).toBe("disabled");
  });

  it("keeps BOUNDARY-063 behaviorally off without explicit entries and honors its disable control", () => {
    const unconfigured = runWorkspaceServerAnalysis(input());
    expect(unconfigured.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("BOUNDARY-063");
    expect(unconfigured.execution.find(({ ruleId }) => ruleId === "BOUNDARY-063").status).toBe("not-applicable");

    const otherApplication = runWorkspaceServerAnalysis(input({ rules: { "BOUNDARY-063": { options: {
      entries: [{ file: "desktop/src/modules/orders/composition/setup.ts", export: "setupOrders" }],
    } } } }));
    expect(otherApplication.execution.find(({ ruleId }) => ruleId === "BOUNDARY-063")).toMatchObject({
      status: "not-applicable", scope: { paths: [] },
    });

    const disabled = runWorkspaceServerAnalysis(input({ rules: { "BOUNDARY-063": { enabled: false, options: {
      entries: [{ file: "api/src/modules/orders/composition/setup.ts", export: "setupOrders" }],
    } } } }));
    expect(disabled.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("BOUNDARY-063");
    expect(disabled.execution.find(({ ruleId }) => ruleId === "BOUNDARY-063").status).toBe("disabled");
  });

  it("reports a confirmed missing configured composition binding and keeps unknown bindings separate", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-server-port-bindings-"));
    const compositionFile = "api/src/modules/orders/composition/setup.ts";
    const entry = { file: compositionFile, export: "setupOrders" };
    state.portGraph = {
      apiVersion: "monoatlas.ports-and-adapters/v1",
      status: "unknown",
      boundaries: [{ owner: "server-orders", nodeId: "feature.composition", path: "api/src/modules/orders/composition",
        repositoryOwner: { applicationId: "api", unitId: "orders" } }],
      compositionEntries: [{ owner: "server-orders", name: "setupOrders", location: { file: compositionFile, line: 1, column: 1 } }],
      bindings: [
        { owner: "server-orders", entries: ["setupOrders"], operation: "createPlaceOrder", parameter: 0,
          dependency: "store", ports: ["server-orders::application/ports/out/order-store-port.ts#OrderStore"],
          location: { file: compositionFile, line: 8, column: 13 }, status: "missing", candidates: [] },
        { owner: "server-orders", entries: ["setupOrders"], operation: "createPlaceOrder", parameter: 0,
          dependency: "mailer", ports: ["server-orders::application/ports/out/email-port.ts#Email"],
          location: { file: compositionFile, line: 8, column: 13 }, status: "unknown", candidates: [], reason: "dynamic-container-resolution" },
      ],
      adapterPoints: [],
      unknown: [],
    };
    try {
      for (const file of ["api/src/modules/orders/domain/model.ts", compositionFile]) {
        const target = path.join(root, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, "export {}\n");
      }
      const result = runWorkspaceServerAnalysis(input({
        root,
        rules: { "BOUNDARY-063": { options: { entries: [entry] } } },
        files: ["api/src/modules/orders/domain/model.ts", compositionFile].map((path) => ({ path, workspaceId: "api",
          owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" } })),
      }));

      expect(result.diagnostics.filter(({ ruleId }) => ruleId === "BOUNDARY-063")).toEqual([
        expect.objectContaining({ severity: "error", location: { file: compositionFile, line: 8, column: 13 },
          message: expect.stringContaining("createPlaceOrder"), evidence: expect.objectContaining({ dependency: "store", status: "missing" }) }),
        expect.objectContaining({ severity: "warning", location: { file: compositionFile, line: 8, column: 13 },
          message: expect.stringContaining("mailer"), evidence: expect.objectContaining({ reason: "dynamic-container-resolution" }) }),
      ]);
      expect(result.execution.find(({ ruleId }) => ruleId === "BOUNDARY-063")).toMatchObject({ status: "unknown",
        scope: { coverage: "unknown", paths: [compositionFile] } });
      expect(result.errors).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("records source parser errors as failures and skips the stage for eslint-only", () => {
    state.effectFacts = { effects: [], unknown: [], errors: [{ stage: "server-architecture", field: "api/src/modules/orders/domain/model.ts", message: "Could not parse source." }] };
    const failed = runWorkspaceServerAnalysis(input());
    expect(failed.errors).toHaveLength(1);
    expect(failed.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001").status).toBe("failed");

    const skipped = runWorkspaceServerAnalysis(input({ command: "lint", eslintArgs: ["--eslint-only"] }));
    expect(skipped.diagnostics).toEqual([]);
    expect(skipped.server.portsAndAdapters.status).toBe("not-run");
    expect(skipped.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001").status).toBe("not-selected");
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
    expect(result.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001").scope.paths).toEqual([kept]);
    expect(evaluateServerArchitecture.mock.calls.at(-1)[0].graph.edges.map(({ path }) => path)).toEqual([kept]);
  });

  it("selects root-app sources and tests while excluding files owned by a nested workspace", () => {
    const source = "src/modules/orders/domain/model.ts";
    const test = "tests/orders/domain/model.test.ts";
    const nested = "apps/child/src/modules/orders/domain/model.ts";
    const owner = { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" };
    const rootApplication = { id: "api", workspaceId: "api", root: ".", profile: { id: "node-server" },
      owner: { kind: "application", applicationId: "api", workspaceId: "api" }, paths: { source: "src", tests: "tests" },
      architecture: { directories: { tests: "tests" }, modules: { orders: { portsAndAdapters: false } } },
      roles: { domain: "domain", application: "application", infrastructure: "infrastructure", composition: "composition", presentation: "presentation" },
      units: [{ id: "orders", path: "src/modules/orders", owner }], rules: {} };
    runWorkspaceServerAnalysis({ root: "/repo", config: { model: { applications: [rootApplication] }, tooling: { rules: {}, ignores: [] } },
      inventory: { files: [
        { path: source, workspaceId: "api", owner },
        { path: test, workspaceId: "api", owner, testOnly: true },
        { path: nested, workspaceId: "child", owner: { kind: "business-unit", applicationId: "child", unitId: "orders", workspaceId: "child" } },
      ] }, graph: { edges: [{ path: source }, { path: nested }] }, command: "repo" });

    expect(evaluateServerArchitecture.mock.calls.at(-1)[0].testPaths).toEqual([test]);
    expect(evaluateServerArchitecture.mock.calls.at(-1)[0].graph.edges).toEqual([{ path: source }]);
    expect(collectServerEffectFacts.mock.calls.at(-1)[0].files).toEqual([source]);
  });

  it("uses root-app module entries for public type locality and excludes a nested owner", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-server-type-locality-"));
    try {
      const source = "src/modules/orders/index.ts";
      const dedicated = "src/modules/orders/domain/public.types.ts";
      const privateSource = "src/modules/orders/domain/model.ts";
      const nested = "src/modules/orders/nested-workspace/src/model.ts";
      const owner = { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" };
      const childOwner = { kind: "application", applicationId: "child", workspaceId: "child" };
      for (const [file, contents] of [[source, 'export interface PublicShape { value: string; }\nexport type { DedicatedShape } from "./domain/public.types.js";\n'],
        [dedicated, "export interface DedicatedShape { id: string; }\n"],
        [privateSource, "export interface PrivateShape { value: number; }\n"],
        [nested, "export interface NestedShape { value: string; }\n"]]) {
        const target = path.join(root, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, contents);
      }
      fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ["src/**/*.ts"] }));
      const application = { id: "api", workspaceId: "api", root: ".", profile: { id: "node-server" },
        owner: { kind: "application", applicationId: "api", workspaceId: "api" }, paths: { source: "src", tests: "tests" },
        architecture: { directories: { tests: "tests" }, entries: { public: "index.ts" } },
        roles: { domain: "domain", application: "application", infrastructure: "infrastructure", composition: "composition", presentation: "presentation" },
        units: [{ id: "orders", path: "src/modules/orders", owner }], rules: {} };
      const result = runWorkspaceServerAnalysis({ root, config: { model: { applications: [application] }, tooling: { ignores: [], rules: {
        "TYPE-001": { enabled: true, severity: "error", options: {}, exceptions: [] },
        "TYPE-003": { enabled: true, severity: "error", options: {}, exceptions: [] },
        "TYPE-004": { enabled: true, severity: "error", options: {}, exceptions: [] },
      } } }, inventory: { files: [
        { path: source, workspaceId: "api", owner },
        { path: dedicated, workspaceId: "api", owner },
        { path: privateSource, workspaceId: "api", owner },
        { path: nested, workspaceId: "child", owner: childOwner },
      ] }, projects: [{ path: "tsconfig.json", workspaceId: "api", owner: application.owner,
        fileNames: [path.join(root, source), path.join(root, dedicated), path.join(root, privateSource), path.join(root, nested)] }], graph: { edges: [] }, command: "repo" });

      expect(result.diagnostics.filter(({ ruleId }) => ruleId === "TYPE-001").map(({ location }) => location.file)).toEqual([source]);
      expect(result.diagnostics.filter(({ ruleId }) => ruleId === "TYPE-003").map(({ location }) => location.file)).toEqual([privateSource]);
      expect(result.diagnostics.some(({ ruleId, location }) => ["TYPE-003", "TYPE-004"].includes(ruleId) && location.file === dedicated)).toBe(false);
      expect(result.diagnostics.some(({ location }) => location.file === nested)).toBe(false);
      expect(result.execution.find(({ ruleId }) => ruleId === "TYPE-003")).toMatchObject({
        status: "completed", owner: { applicationId: "api" }, scope: { coverage: "observed", paths: [source, dedicated, privateSource].sort() },
      });
      const eslintOnly = runWorkspaceServerAnalysis({ root, config: { model: { applications: [application] }, tooling: { ignores: [], rules: {
        "TYPE-001": false, "TYPE-003": { enabled: true, severity: "error", options: {}, exceptions: [] }, "TYPE-004": false,
      } } }, inventory: { files: [{ path: source, workspaceId: "api", owner }] },
      projects: [{ path: "tsconfig.json", workspaceId: "api", owner: application.owner, fileNames: [path.join(root, source)] }],
      graph: { edges: [] }, command: "lint", eslintArgs: ["--eslint-only"] });
      expect(eslintOnly.execution.find(({ ruleId }) => ruleId === "TYPE-003").status).toBe("not-selected");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("marks applications with no owned source as unknown without claiming observed coverage", () => {
    const result = runWorkspaceServerAnalysis(input({ files: [] }));
    expect(result.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001"))
      .toMatchObject({ status: "unknown", scope: { paths: [], coverage: "unknown" } });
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

  it("reports a port-adapter observation once when the evaluator returns the same observation", () => {
    const file = "api/src/modules/orders/presentation/page.ts";
    const owner = { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" };
    const observation = { file, reason: "unsupported-wrapper", repositoryOwner: owner };
    state.portGraph.unknown = [observation];
    state.evaluation.unknown = [observation, { file, reason: "different-observation" }];

    const result = runWorkspaceServerAnalysis(input({ files: [{ path: file, workspaceId: "api", owner }] }));

    expect(result.unknown.map(({ reason }) => reason)).toEqual(["unsupported-wrapper", "different-observation"]);
    expect(result.server.applications[0].unknown).toEqual(result.unknown);
    expect(result.execution.find(({ ruleId }) => ruleId === "BOUNDARY-040").status).toBe("unknown");
  });
});
