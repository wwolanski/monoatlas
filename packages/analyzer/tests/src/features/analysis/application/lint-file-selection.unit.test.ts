import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { analyzeWorkspace, executeWorkspace, planWorkspace } from "#src/features/analysis/application/analyze-workspace.js";
import type { WorkspaceConfig, WorkspaceContext, WorkspaceInventory, WorkspaceOperations } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { workspaceEslintArgumentError } from "#src/features/analysis/application/workspace-arguments.js";
import { lintFileObservationAdapter } from "#src/features/analysis/infrastructure/adapters/out/eslint/lint-file-observation-adapter.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-file-selection-")); roots.push(root);
  fs.mkdirSync(path.join(root, "api/src"), { recursive: true });
  fs.writeFileSync(path.join(root, "api/src/a.js"), "const a = 1;\n");
  fs.writeFileSync(path.join(root, "api/src/b.js"), "const b = 1;\n");
  const authored = repositoryModelConfig({ apps: [], packages: [], unmanaged: [], servers: [{ id: "api", workspaceId: "api", root: "api", units: ["orders"] }] });
  const model = resolveRepositoryModel(authored);
  const config = { ...authored, model } as WorkspaceConfig;
  const owner = model.applications[0].owner;
  const inventory: WorkspaceInventory = { nodes: [{ id: "api", owner, root: "api", managed: true }],
    files: ["a", "b"].map((name) => ({ path: `api/src/${name}.js`, workspaceId: "api", owner })), issues: [], excluded: [] };
  const output = { diagnostics: [], errors: [], execution: [] };
  const operations = {
    fingerprint: vi.fn(() => "stable"), discover: vi.fn(() => inventory), ...lintFileObservationAdapter,
    discoverProjects: vi.fn(() => ({ projects: [], errors: [] })),
    observe: vi.fn(() => ({ nodes: inventory.nodes, edges: [], manifests: [], projects: [], errors: [], prerequisites: [], unknown: [] })),
    evaluate: vi.fn(() => []), runTools: vi.fn<NonNullable<WorkspaceOperations["runTools"]>>(() => Promise.resolve(output)),
    runClients: vi.fn<NonNullable<WorkspaceOperations["runClients"]>>(() => Promise.resolve(output)),
    createResolverContext: vi.fn(() => ({})),
  } satisfies WorkspaceOperations;
  const context: WorkspaceContext = { root, config, command: "lint", scope: { mode: "selected", owners: ["application:api"] },
    eslintArgs: ["--eslint-only", "--file", "api/src/a.js"] };
  return { root, inventory, operations, context };
}

describe("explicit lint files", () => {
  it("accepts repeatable literal files only for ESLint lint", () => {
    expect(workspaceEslintArgumentError("lint", ["--eslint-only", "--file", "a.js", "--file", "b.js"])).toBeNull();
    expect(workspaceEslintArgumentError("lint", ["--file", "a.js"])).toMatch(/eslint-only/);
    expect(workspaceEslintArgumentError("lint", ["--eslint-only", "--file", "*.js"])).toMatch(/literal/);
  });
  it("passes only selected files to providers and keeps full inventory for evidence", () => {
    const { operations, context } = fixture();
    const result = planWorkspace(operations, context);
    expect(result.kind).toBe("ready");
    if (result.kind !== "ready" || result.plan.kind !== "read") throw new Error("Expected read plan");
    expect(result.plan.baseContext.inventory.files.map(({ path: file }) => file)).toEqual(["api/src/a.js"]);
    expect(result.plan.observation.workspace.files).toHaveLength(2);
  });
  it("reports explicit-file coverage as partial", async () => {
    const { operations, context } = fixture();
    const report = await analyzeWorkspace(operations, context);
    expect(report.limitations).toContain("ESLint was restricted to explicit files; this run does not establish full-owner coverage.");
    expect(report.status).not.toBe("observed");
  });
  it.each(["../outside.js", "api/src/missing.js"]) ("rejects an invalid file before execution: %s", (file) => {
    const { operations, context } = fixture();
    const result = planWorkspace(operations, { ...context, eslintArgs: ["--eslint-only", "--file", file] });
    expect(result.kind).toBe("stopped");
    expect(operations.runTools).not.toHaveBeenCalled();
  });
  it("rejects symlinks and requires one explicit owner", () => {
    const { operations, context, inventory, root } = fixture();
    const file = "api/src/link.js";
    fs.symlinkSync(path.join(root, "api/src/a.js"), path.join(root, file));
    inventory.files.push({ path: file, workspaceId: "api", owner: inventory.files[0].owner });
    expect(planWorkspace(operations, { ...context, eslintArgs: ["--eslint-only", "--file", file] }).kind).toBe("stopped");
    expect(planWorkspace(operations, { ...context, scope: undefined }).kind).toBe("stopped");
  });
  it("preflights before writing and only passes selected files to the fix provider", async () => {
    const { operations, context, root } = fixture();
    operations.runTools.mockImplementation((input) => {
      const files = input.inventory.files.map(({ path: file }) => file);
      if (input.eslintArgs?.includes("--fix")) for (const file of files) fs.writeFileSync(path.join(root, file), "fixed\n");
      return Promise.resolve({ diagnostics: [], errors: [], execution: [{ executor: { provider: "eslint", integration: "command", rule: "eslint" },
        status: "completed", scope: { kind: "paths", paths: files, coverage: "observed", description: "Lint completed." } }] });
    });
    const fixContext = { ...context, eslintArgs: [...context.eslintArgs!, "--fix"] };
    const planned = planWorkspace(operations, fixContext);
    if (planned.kind !== "ready") throw new Error("Expected fix plan");
    const result = await executeWorkspace(operations, fixContext, planned);
    expect(result.fix?.errors).toEqual([]);
    expect(fs.readFileSync(path.join(root, "api/src/a.js"), "utf8")).toBe("fixed\n");
    expect(fs.readFileSync(path.join(root, "api/src/b.js"), "utf8")).toBe("const b = 1;\n");
    expect(operations.runTools.mock.calls[0][0].eslintArgs).not.toContain("--fix");
    expect(operations.runTools.mock.calls[1][0].eslintArgs).toContain("--fix");
  });
  it("does not run fixes when preflight cannot cover every selected file", async () => {
    const { operations, context } = fixture();
    const fixContext = { ...context, eslintArgs: [...context.eslintArgs!, "--fix"] };
    const planned = planWorkspace(operations, fixContext);
    if (planned.kind !== "ready") throw new Error("Expected fix plan");
    const result = await executeWorkspace(operations, fixContext, planned);
    expect(result.fix?.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "invalid-file-selection" })]));
    expect(operations.runTools.mock.calls.every(([input]) => !input.eslintArgs?.includes("--fix"))).toBe(true);
  });
});
