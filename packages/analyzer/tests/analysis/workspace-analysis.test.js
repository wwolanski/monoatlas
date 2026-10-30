import { describe, expect, it, vi } from "vitest";
import { analyzeWorkspace } from "../../src/application/analysis/analyze-workspace.js";
import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { resolveRepositoryModel } from "@repoatlas/analyzer/architecture";

function setup() {
  const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [], servers: [{ id: "api", workspaceId: "api", root: "api", units: ["orders"] }] });
  config.model = resolveRepositoryModel(config);
  const owner = config.model.applications[0].owner;
  const inventory = { nodes: [{ id: "api", workspaceId: "api", owner, root: "api", managed: true }],
    files: [{ path: "api/src/main.ts", workspaceId: "api", owner }], excluded: [], issues: [] };
  const operations = { fingerprint: vi.fn(() => "stable"), discover: vi.fn(() => inventory),
    discoverProjects: vi.fn(() => ({ projects: [], errors: [] })),
    observe: vi.fn(() => ({ nodes: inventory.nodes, edges: [], manifests: [], projects: [], unknown: [], errors: [], prerequisites: [] })),
    evaluate: vi.fn(() => []), runTools: vi.fn(async () => ({ diagnostics: [], errors: [], execution: [] })),
    runClients: vi.fn(async () => ({ diagnostics: [], errors: [], execution: [] })) };
  return { operations, context: { root: "/repo", config, command: "repo" }, owner, inventory };
}

describe("R2 analysis orchestration", () => {
  it("reports per-owner selected checks without granting server architecture coverage", async () => {
    const { operations, context, owner } = setup();
    const result = await analyzeWorkspace(operations, context);
    expect(result).toMatchObject({ apiVersion: "repoatlas.analysis/v2", ok: true, status: "partial", coverage: { repoWide: false }, freshness: { status: "current" } });
    expect(result.execution.records).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner, ruleId: "DEPS-003", status: "completed", scope: expect.objectContaining({ paths: ["api/src/main.ts"], coverage: "observed" }) }),
      expect.objectContaining({ owner, status: "unsupported", executor: expect.objectContaining({ rule: "node-server" }) }),
    ]));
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
    expect(unknown.execution.records.find(({ ruleId }) => ruleId === "DEPS-003").scope.coverage).toBe("unknown");
    operations.runTools.mockRejectedValue(new Error("provider crash"));
    const failed = await analyzeWorkspace(operations, context);
    expect(failed.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "provider-error", message: "provider crash" })]));
    expect(failed.execution.records).toEqual(expect.arrayContaining([expect.objectContaining({ status: "failed" })]));
    expect(operations.runClients).toHaveBeenCalledTimes(2);
  });
  it("retains executor outcome but invalidates a report when inputs change during checking", async () => {
    const { operations, context } = setup();
    operations.fingerprint.mockReturnValueOnce("before").mockReturnValueOnce("after");
    const result = await analyzeWorkspace(operations, context);
    expect(result).toMatchObject({ ok: false, freshness: { status: "stale" } });
    expect(result.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "stale-inputs" })]));
  });
  it("keeps command selection independent of disabled controls", async () => {
    const { operations, context } = setup();
    context.config.tooling.rules["DEPS-003"] = false;
    let result = await analyzeWorkspace(operations, context);
    expect(result.execution.records.find(({ ruleId }) => ruleId === "DEPS-003").status).toBe("disabled");
    result = await analyzeWorkspace(operations, { ...context, command: "typecheck" });
    expect(operations.observe).toHaveBeenCalledTimes(1);
    expect(result.execution.records.find(({ ruleId }) => ruleId === "DEPS-003").status).toBe("not-selected");
    expect(result.graph.status).toBe("not-run");
  });
});
