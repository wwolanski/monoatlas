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

import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { runWorkspaceServerAnalysis } from "../../../src/features/analysis/composition/workspace-server-analysis.js";
import { collectServerEffectFacts } from "../../../src/features/analysis/infrastructure/eslint/server-effect-facts.js";
import { evaluateServerArchitecture } from "../../../src/features/architecture/domain/server-boundary-contract.js";

import type * as serverArchitecture from "../../../src/features/architecture/domain/server-architecture.js";
import type * as portAdapterFacts from "../../../src/features/repository/infrastructure/observation/port-adapter-facts.js";

type AnalysisInput = Parameters<typeof runWorkspaceServerAnalysis>[0];
interface Observation {
  reason: string;
  file: string;
  repositoryOwner?: { applicationId: string; unitId: string; workspaceId: string };
}
interface MockFacts {
  effectFacts: { effects: []; unknown: []; errors: { stage: string; field: string; message: string }[] };
  evaluation: { findings: { ruleId: string; path: string; line: number; column?: number; details: string; templateData?: { entrypoint: string } }[];
    unknown: Observation[] };
  portGraph: {
    apiVersion: "monoatlas.ports-and-adapters/v1";
    status: "observed" | "unknown";
    boundaries: { owner: string; nodeId: string; path: string; repositoryOwner: { applicationId: string; unitId: string } }[];
    compositionEntries?: { owner: string; name: string; location: Site }[];
    bindings?: { owner: string; entries: string[]; operation: string; parameter: number; dependency: string; ports: string[];
      location: Site; status: "unknown" | "missing"; candidates: string[]; reason?: string }[];
    symbols?: [];
    relations?: [];
    adapterPoints: [];
    unknown: Observation[];
  };
}
interface Site { file: string; line: number; column: number }

const state = vi.hoisted((): MockFacts => ({
  effectFacts: { effects: [], unknown: [], errors: [] },
  evaluation: { findings: [], unknown: [] },
  portGraph: { apiVersion: "monoatlas.ports-and-adapters/v1", status: "observed", boundaries: [], adapterPoints: [], unknown: [] },
}));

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
  ...[["API-010", ["api/src/modules/orders/infrastructure/adapters/in"]],
    ["BOUNDARY-041", ["api/src/modules/orders/infrastructure/api", "api/src/modules/orders/infrastructure/storage"]]].map(([ruleId, paths]) => ({
      ruleId, paths, activation: ruleId === "API-010" ? "directional" : "ports-and-adapters",
      repositoryOwner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" },
      repositoryScope: { kind: "business-unit", applicationId: "api", unitId: "orders" },
    })),
  { ruleId: "BOUNDARY-063", paths: ["api/src/modules/orders/composition"], activation: "ports-and-adapters",
    repositoryOwner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" },
    repositoryScope: { kind: "business-unit", applicationId: "api", unitId: "orders" } },
  { ruleId: "BOUNDARY-007", paths: ["api/src/modules/orders/domain"], activation: "module-layered",
    repositoryOwner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" },
    repositoryScope: { kind: "business-unit", applicationId: "api", unitId: "orders" } }]),
  evaluateServerArchitecture: vi.fn(() => state.evaluation),
}));
vi.mock("#src/features/architecture/domain/server-architecture.js", async (importOriginal) => ({
  ...await importOriginal<typeof serverArchitecture>(),
  serverPortBoundaryContexts: vi.fn(() => [
    { applicationId: "api", unitId: "orders", workspaceId: "api", boundaries: [] },
  ]),
}));
vi.mock("#src/features/analysis/infrastructure/eslint/server-effect-facts.js", () => ({ collectServerEffectFacts: vi.fn(() => state.effectFacts) }));
vi.mock("#src/features/repository/infrastructure/observation/port-adapter-facts.js", async (importOriginal) => ({
  ...await importOriginal<typeof portAdapterFacts>(),
  collectServerPortAdapterFactsWith: vi.fn(() => state.portGraph),
}));

interface InputOptions {
  root?: string;
  appRoot?: string;
  rules?: Record<string, unknown>;
  command?: AnalysisInput["command"];
  eslintArgs?: string[];
  files?: AnalysisInput["inventory"]["files"];
  ignores?: string[];
  edges?: { path: string; to?: string }[];
  unknown?: AnalysisInput["graph"]["unknown"];
  projects?: AnalysisInput["projects"];
  typeRules?: Record<string, unknown>;
}

function input({ root = "/repo", appRoot = "api", rules = {}, command = "repo", eslintArgs = [], files, ignores = [],
  edges = [], unknown = [], projects, typeRules = { "TYPE-001": false, "TYPE-003": false, "TYPE-004": false } }: InputOptions = {}): AnalysisInput {
  const declaration = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: appRoot, units: ["orders"] }],
    packages: [], unmanaged: [] });
  const model = resolveRepositoryModel(declaration);
  const application = { ...model.applications[0], rules };
  const owner = { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" };
  return { root, config: { model: { ...model, applications: [application] }, tooling: { ...declaration.tooling, rules: typeRules, ignores } },
    inventory: { nodes: [], excluded: [], issues: [], files: files ?? [{ path: "api/src/modules/orders/domain/model.ts", workspaceId: "api", owner }] },
    graph: { nodes: [], errors: [], prerequisites: [], edges: edges.map(edge => ({ ...edge, status: "resolved" })), unknown },
    command, eslintArgs, projects };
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

  it("explains empty rule boundaries only when selection and observations are complete", () => {
    const complete = input();
    complete.inventory.selection = { status: "filesystem", scope: "repository", digest: "", membershipDigest: "", ruleFiles: [], indexPaths: [], limitations: [],
      counts: { files: 1, directories: 1, excludedFiles: 0, excludedDirectories: 0 } };
    const records = (value: AnalysisInput) => runWorkspaceServerAnalysis(value).execution.filter(({ ruleId }) => ["API-010", "BOUNDARY-041"].includes(ruleId ?? ""));
    expect(records(complete)).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "API-010", status: "not-applicable", scope: expect.objectContaining({ paths: [], description: expect.stringContaining("inbound adapter") }) }),
      expect.objectContaining({ ruleId: "BOUNDARY-041", status: "not-applicable", scope: expect.objectContaining({ paths: [], description: expect.stringContaining("API or storage") }) }),
    ]));
    const partial = structuredClone(complete);
    partial.inventory.selection!.scope = "paths";
    expect(records(partial).map(({ status }) => status)).toEqual(["unknown", "unknown"]);
    const unreadable = structuredClone(complete);
    state.effectFacts.errors.push({ stage: "server-architecture", field: "api/src/modules/orders/infrastructure/api/broken.ts", message: "read failed" });
    expect(records(unreadable).find(({ ruleId }) => ruleId === "BOUNDARY-041")?.status).toBe("unknown");
    state.effectFacts.errors = [];
    const disabled = input({ rules: { "API-010": false } });
    expect(records(disabled).find(({ ruleId }) => ruleId === "API-010")?.status).toBe("disabled");
    const present = structuredClone(complete);
    present.inventory.files.push({ path: "api/src/modules/orders/infrastructure/api/route.ts", workspaceId: "api",
      owner: complete.inventory.files[0].owner });
    expect(records(present).find(({ ruleId }) => ruleId === "BOUNDARY-041")?.status).toBe("completed");
    const excepted = input({ rules: { "BOUNDARY-041": { exceptions: ["api/src/modules/orders/infrastructure/api/route.ts"] } },
      files: present.inventory.files });
    expect(records(excepted).find(({ ruleId }) => ruleId === "BOUNDARY-041")?.status).toBe("excepted");
    const unresolved = structuredClone(complete);
    unresolved.graph.unknown.push({ workspaceId: "api", reason: "unresolved observation" });
    const result = runWorkspaceServerAnalysis(unresolved);
    expect(result.execution.find(({ ruleId }) => ruleId === "API-010")?.status).toBe("unknown");
    expect(result.unknown).toEqual(expect.arrayContaining([expect.objectContaining({ reason: "unresolved observation" })]));
  });

  it("dispatches owned source, maps findings, and respects per-rule disable controls", () => {
    const selected = runWorkspaceServerAnalysis(input());
    expect(selected.diagnostics.map(({ ruleId, location }) => [ruleId, location?.file, location?.line])).toEqual([
      ["BOUNDARY-001", "api/src/modules/orders/domain/model.ts", 4],
      ["BOUNDARY-007", "api/src/modules/orders/domain/model.ts", 5],
    ]);
    expect(selected.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001")).toMatchObject({ status: "completed", owner: { kind: "business-unit" } });
    const templatedMessage = selected.diagnostics.find(({ ruleId }) => ruleId === "BOUNDARY-007")?.message;
    expect(templatedMessage).toContain("api/src/modules/orders/index.ts");
    expect(templatedMessage).not.toContain("{{entrypoint}}");
    expect(selected.server.portsAndAdapters.status).toBe("observed");

    const disabled = runWorkspaceServerAnalysis(input({ rules: { "BOUNDARY-001": false } }));
    expect(disabled.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["BOUNDARY-007"]);
    expect(disabled.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001")?.status).toBe("disabled");
  });

  it("keeps BOUNDARY-063 behaviorally off without explicit entries and honors its disable control", () => {
    const unconfigured = runWorkspaceServerAnalysis(input());
    expect(unconfigured.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("BOUNDARY-063");
    expect(unconfigured.execution.find(({ ruleId }) => ruleId === "BOUNDARY-063")?.status).toBe("not-applicable");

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
    expect(disabled.execution.find(({ ruleId }) => ruleId === "BOUNDARY-063")?.status).toBe("disabled");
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
    expect(failed.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001")?.status).toBe("failed");

    const skipped = runWorkspaceServerAnalysis(input({ command: "lint", eslintArgs: ["--eslint-only"] }));
    expect(skipped.diagnostics).toEqual([]);
    expect(skipped.server.portsAndAdapters.status).toBe("not-run");
    expect(skipped.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001")?.status).toBe("not-selected");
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
    expect(result.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001")?.scope.paths).toEqual([kept]);
    expect(vi.mocked(evaluateServerArchitecture).mock.calls.at(-1)?.[0]?.graph?.edges?.map(({ path }) => path)).toEqual([kept]);
  });

  it("selects root-app sources and tests while excluding files owned by a nested workspace", () => {
    const source = "src/modules/orders/domain/model.ts";
    const test = "tests/orders/domain/model.test.ts";
    const nested = "apps/child/src/modules/orders/domain/model.ts";
    const owner = { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" };
    runWorkspaceServerAnalysis(input({ appRoot: ".", typeRules: {}, files: [
      { path: source, workspaceId: "api", owner },
      { path: test, workspaceId: "api", owner, testOnly: true },
      { path: nested, workspaceId: "child", owner: { ...owner, applicationId: "child", workspaceId: "child" } },
    ], edges: [{ path: source }, { path: nested }] }));

    expect(vi.mocked(evaluateServerArchitecture).mock.calls.at(-1)?.[0]?.testPaths).toEqual([test]);
    expect(vi.mocked(evaluateServerArchitecture).mock.calls.at(-1)?.[0]?.graph?.edges).toEqual([{ path: source, status: "resolved" }]);
    expect(vi.mocked(collectServerEffectFacts).mock.calls.at(-1)?.[0]?.files).toEqual([source]);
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
      const applicationOwner = { kind: "application", applicationId: "api", workspaceId: "api" };
      const result = runWorkspaceServerAnalysis(input({ root, appRoot: ".", typeRules: {
        "TYPE-001": { enabled: true, severity: "error", options: {}, exceptions: [] },
        "TYPE-003": { enabled: true, severity: "error", options: {}, exceptions: [] },
        "TYPE-004": { enabled: true, severity: "error", options: {}, exceptions: [] },
      }, files: [
        { path: source, workspaceId: "api", owner },
        { path: dedicated, workspaceId: "api", owner },
        { path: privateSource, workspaceId: "api", owner },
        { path: nested, workspaceId: "child", owner: childOwner },
      ], projects: [{ path: "tsconfig.json", workspaceId: "api", owner: applicationOwner,
        fileNames: [path.join(root, source), path.join(root, dedicated), path.join(root, privateSource), path.join(root, nested)] }] }));

      expect(result.diagnostics.filter(({ ruleId }) => ruleId === "TYPE-001").map(({ location }) => location?.file)).toEqual([source]);
      expect(result.diagnostics.filter(({ ruleId }) => ruleId === "TYPE-003").map(({ location }) => location?.file)).toEqual([privateSource]);
      expect(result.diagnostics.some(({ ruleId, location }) => ["TYPE-003", "TYPE-004"].includes(ruleId) && location?.file === dedicated)).toBe(false);
      expect(result.diagnostics.some(({ location }) => location?.file === nested)).toBe(false);
      expect(result.execution.find(({ ruleId }) => ruleId === "TYPE-003")).toMatchObject({
        status: "completed", owner: { applicationId: "api" }, scope: { coverage: "observed", paths: [source, dedicated, privateSource].sort() },
      });
      const eslintOnly = runWorkspaceServerAnalysis(input({ root, appRoot: ".", typeRules: {
        "TYPE-001": false, "TYPE-003": { enabled: true, severity: "error", options: {}, exceptions: [] }, "TYPE-004": false,
      }, files: [{ path: source, workspaceId: "api", owner }],
      projects: [{ path: "tsconfig.json", workspaceId: "api", owner: applicationOwner, fileNames: [path.join(root, source)] }],
      command: "lint", eslintArgs: ["--eslint-only"] }));
      expect(eslintOnly.execution.find(({ ruleId }) => ruleId === "TYPE-003")?.status).toBe("not-selected");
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
    expect(result.execution.find(({ ruleId }) => ruleId === "BOUNDARY-001")?.status).toBe("unknown");
    expect(result.execution.find(({ ruleId }) => ruleId === "BOUNDARY-002")?.status).toBe("completed");
  });

  it("keeps port-adapter unknowns with their owning module and matching rule", () => {
    const presentation = "api/src/modules/orders/presentation/page.ts";
    state.portGraph.unknown = [{ file: presentation, reason: "unsupported-wrapper",
      repositoryOwner: { applicationId: "api", unitId: "billing", workspaceId: "api" } }];
    const result = runWorkspaceServerAnalysis(input({ files: [presentation].map((path) => ({ path, workspaceId: "api",
      owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" } })) }));
    expect(result.execution.find(({ ruleId }) => ruleId === "BOUNDARY-040")?.status).toBe("completed");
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
    expect(result.execution.find(({ ruleId }) => ruleId === "BOUNDARY-040")?.status).toBe("unknown");
  });
});
