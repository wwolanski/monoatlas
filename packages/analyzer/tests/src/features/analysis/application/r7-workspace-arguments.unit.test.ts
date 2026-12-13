import { describe, expect, it, vi } from "vitest";

import { analyzeWorkspace } from "#src/features/analysis/application/analyze-workspace.js";
import type {
  WorkspaceConfig,
  WorkspaceContext,
  WorkspaceGraph,
  WorkspaceInventory,
  WorkspaceOperations,
} from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

function setup() {
  const authored: unknown = repositoryModelConfig({ apps: [], packages: [], unmanaged: [], servers: [] });
  const model = resolveRepositoryModel(authored);
  const rules: Record<string, unknown> = {};
  const config: WorkspaceConfig = { model, tooling: { rules, tools: { output: { format: "json" } } } };
  const context: WorkspaceContext = { root: process.cwd(), command: "repo", config };
  const inventory: WorkspaceInventory = { nodes: [], files: [], excluded: [], issues: [] };
  const graph: WorkspaceGraph = { nodes: [], edges: [], manifests: [], projects: [], errors: [], prerequisites: [], unknown: [] };
  const operations = {
    fingerprint: vi.fn<WorkspaceOperations["fingerprint"]>(() => "stable"),
    discover: vi.fn<WorkspaceOperations["discover"]>(() => inventory),
    discoverProjects: vi.fn<WorkspaceOperations["discoverProjects"]>(() => ({ projects: [], errors: [] })),
    observe: vi.fn<WorkspaceOperations["observe"]>(() => graph),
    evaluate: vi.fn<WorkspaceOperations["evaluate"]>(() => []),
    runTools: vi.fn<NonNullable<WorkspaceOperations["runTools"]>>(() => Promise.resolve({ diagnostics: [], errors: [], execution: [] })),
    runClients: vi.fn<NonNullable<WorkspaceOperations["runClients"]>>(() => Promise.resolve({ diagnostics: [], errors: [], execution: [] })),
  };
  return { operations, context };
}

describe("workspace ESLint argument contract", () => {
  it.each(["check", "repo", "typecheck", "dead-code"] as const)("rejects autofix outside lint in the public analysis flow: %s", async (command) => {
    const { operations, context } = setup();
    const result = await analyzeWorkspace(operations, { ...context, command, eslintArgs: ["--fix"] });
    expect(result.errors).toEqual([expect.objectContaining({ code: "unsupported-arguments" })]);
    expect(operations.discover).not.toHaveBeenCalled();
  });

  it.each([
    ["--fix"],
    ["--cache"],
    ["--ignore-pattern=services/**"],
    ["--global=window"],
    ["--checks-only", "--eslint-only"],
  ] as const)("rejects unsupported arguments before executing any owner: %j", async (...args: string[]) => {
    const { operations, context } = setup();
    const result = await analyzeWorkspace(operations, { ...context, command: "check", eslintArgs: args });
    expect(result).toMatchObject({ ok: false, status: "error", errors: [{ stage: "eslint", code: "unsupported-arguments" }] });
    expect(result.execution.records).toEqual([expect.objectContaining({ status: "failed", scope: expect.objectContaining({ coverage: "unknown" }) })]);
    expect(operations.discover).not.toHaveBeenCalled();
    expect(operations.runTools).not.toHaveBeenCalled();
    expect(operations.runClients).not.toHaveBeenCalled();
  });
});
