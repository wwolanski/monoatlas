import { describe, expect, it, vi } from "vitest";

import { analyzeWorkspace } from "#src/features/analysis/application/analyze-workspace.js";
import type { WorkspaceConfig, WorkspaceContext, WorkspaceGraph, WorkspaceInventory, WorkspaceOperations, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import {
  availableStageExecutors,
  stageExecutorState,
} from "#src/features/analysis/application/stages.js";
import type { Executor } from "#src/features/analysis/domain/evidence-plan.types.js";
import {
  createExecutionRecord,
  repositoryScope,
} from "#src/features/analysis/domain/execution-evidence.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { explicitFixtureConfig } from "../../../../../../../tests/support/explicit-fixture-config.js";

type StageConfig = Parameters<typeof stageExecutorState>[1]["config"];
type PackageLayerPolicy = NonNullable<NonNullable<NonNullable<StageConfig["model"]>["packages"]>[number]["policy"]>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new TypeError(`Expected ${label} to be an object`);
  return value;
}

function stageTools(value: unknown): Record<string, { enabled: boolean }> {
  const authoredTools = asRecord(value, "tooling.tools");
  const tools: Record<string, { enabled: boolean }> = {};
  for (const name of ["eslint", "typecheck", "knip"]) {
    const enabled = asRecord(authoredTools[name], `tooling.tools.${name}`).enabled;
    if (typeof enabled !== "boolean") throw new TypeError(`Expected tooling.tools.${name}.enabled to be a boolean`);
    tools[name] = { enabled };
  }
  return tools;
}

const configFor = (overrides: Record<string, unknown> = {}): StageConfig => {
  const authoredInput = { ...overrides };
  if (authoredInput.architecture === null) delete authoredInput.architecture;
  const authoredValue: unknown = explicitFixtureConfig({
    paths: { source: "src", features: null, packages: null, tests: null, tsconfig: "tsconfig.json" },
    tools: {
      eslint: { enabled: true },
      typecheck: { enabled: true },
      knip: { enabled: true },
    },
    ...authoredInput,
  });
  const authored = asRecord(authoredValue, "explicit repository fixture");
  const model = resolveRepositoryModel(authored);
  const tooling = asRecord(authored.tooling, "tooling");
  return { model, tools: stageTools(tooling.tools) };
};

function workspaceHarness() {
  const authored: unknown = repositoryModelConfig();
  const model = resolveRepositoryModel(authored);
  const config: WorkspaceConfig = { model, tooling: { rules: {}, tools: { output: { format: "json" } } } };
  const context: WorkspaceContext = { root: "/repo", config, command: "repo" };
  type TestWorkspaceNode = WorkspaceInventory["nodes"][number] & { workspaceId: string };
  const nodes: TestWorkspaceNode[] = [
    { id: "$root", workspaceId: "$root", root: ".", managed: true, manifestPath: "package.json", manifest: { name: "fixture" }, owner: { kind: "repository" } },
    ...model.applications.map((application) => ({
      id: application.workspaceId, workspaceId: application.workspaceId, root: application.root, owner: application.owner,
      managed: true, manifestPath: `${application.root}/package.json`, manifest: { name: `@fixture/${application.id}` },
    })),
  ];
  const inventory: WorkspaceInventory = { nodes, files: [], excluded: [], issues: [] };
  const graph: WorkspaceGraph = { nodes, edges: [], manifests: [], projects: [], errors: [], prerequisites: [], unknown: [] };
  const operations = {
    fingerprint: vi.fn<WorkspaceOperations["fingerprint"]>(() => "stable"),
    discover: vi.fn<WorkspaceOperations["discover"]>(() => inventory),
    discoverProjects: vi.fn<WorkspaceOperations["discoverProjects"]>(() => ({ projects: [], errors: [] })),
    observe: vi.fn<WorkspaceOperations["observe"]>(() => graph),
    evaluate: vi.fn<WorkspaceOperations["evaluate"]>(() => []),
    runTools: vi.fn<NonNullable<WorkspaceOperations["runTools"]>>(),
    runClients: vi.fn<NonNullable<WorkspaceOperations["runClients"]>>(() => Promise.resolve({ diagnostics: [], errors: [], execution: [] })),
  };
  return { operations, context };
}

describe("analysis stages", () => {
  it("selects type-locality with checks while keeping it independent of ESLint", () => {
    const typeLocality: Executor = { provider: "monoatlas", integration: "repository-check", rule: "type-locality" };
    const config = configFor({ tools: { eslint: { enabled: false }, typecheck: { enabled: true }, knip: { enabled: true } } });

    expect(stageExecutorState(typeLocality, { config, command: "lint", eslintArgs: ["--eslint-only"] }))
      .toEqual({ enabled: true, selected: false });
    expect(stageExecutorState(typeLocality, { config, command: "lint", eslintArgs: ["--checks-only"] }))
      .toEqual({ enabled: true, selected: true });
    expect(stageExecutorState(typeLocality, { config, command: "check", eslintArgs: [] }))
      .toEqual({ enabled: true, selected: true });
  });

  it("attributes custom repository checks to lint-stage command selection", () => {
    const customCheck: Executor = { provider: "monoatlas", integration: "repository-check", rule: "custom-audit" };
    const config = configFor();

    expect(stageExecutorState(customCheck, { config, command: "lint", eslintArgs: ["--eslint-only"] }))
      .toEqual({ enabled: true, selected: false });
    expect(stageExecutorState(customCheck, { config, command: "lint", eslintArgs: ["--checks-only"] }))
      .toEqual({ enabled: true, selected: true });
  });

  it("discovers package ports-and-adapters executors and selects only enabled layered packages", () => {
    const executor: Executor = { provider: "monoatlas", integration: "native", rule: "package-ports-and-adapters" };
    const features: NonNullable<PackageLayerPolicy["features"]> = { orders: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" } };
    const configWithFeatures: StageConfig = {
      tools: {}, model: { packages: [{ policy: { enabled: true, layout: "layered", layers: {}, features } }] },
    };
    expect(stageExecutorState(executor, { config: configWithFeatures, command: "lint", eslintArgs: ["--checks-only"] }))
      .toMatchObject({ enabled: true, selected: true });
    expect(stageExecutorState(executor, { config: configWithFeatures, command: "lint", eslintArgs: ["--eslint-only"] }))
      .toMatchObject({ enabled: true, selected: false });
    expect(availableStageExecutors()).toContainEqual(executor);

    const baseConfig = configFor();
    expect(stageExecutorState(executor, { config: {
      ...baseConfig, model: { ...baseConfig.model, packages: [{ policy: { enabled: false, layout: "layered", layers: {}, portsAndAdapters: true } }] },
    }, command: "check" })).toEqual({ enabled: true, selected: false });
    expect(stageExecutorState(executor, { config: {
      ...baseConfig, model: { ...baseConfig.model, packages: [{ policy: { enabled: true, layout: "layered", layers: {}, portsAndAdapters: true } }] },
    }, command: "check" })).toEqual({ enabled: true, selected: true });
    expect(stageExecutorState(executor, { config: {
      ...baseConfig, model: { ...baseConfig.model, packages: [{ policy: { enabled: true, layout: "flat", layers: {}, portsAndAdapters: true } }] },
    }, command: "check" })).toEqual({ enabled: true, selected: false });
  });

  it("aggregates provider outcomes in the canonical analysis and execution envelopes", async () => {
    const { operations, context } = workspaceHarness();
    const executor: Executor = { provider: "example", integration: "native", rule: "custom-audit" };
    const diagnostic = createDiagnostic({
      ruleId: "CUSTOM-001", capability: "custom.audit", provider: { id: "example", rule: "custom-audit" },
      severity: "warning", certainty: "deterministic", message: "custom stage ran",
    });
    const recorded = createExecutionRecord({
      executor, status: "completed", scope: repositoryScope("Provider command outcome; analyzed paths are unknown."),
    });
    const execution: WorkspaceRecord[] = [{
      executor: recorded.executor, ...(recorded.ruleId === undefined ? {} : { ruleId: recorded.ruleId }),
      status: recorded.status, scope: recorded.scope,
    }];
    operations.runTools.mockResolvedValue({
      diagnostics: [diagnostic],
      errors: [],
      execution,
    });
    const result = await analyzeWorkspace(operations, context);

    expect(operations.runTools).toHaveBeenCalledTimes(1);
    expect(result.diagnostics).toEqual([diagnostic]);
    expect(result).toMatchObject({
      apiVersion: "monoatlas.analysis/v2",
      execution: { apiVersion: "monoatlas.execution/v2" },
      coverage: { apiVersion: "monoatlas.workspace-coverage/v1" },
    });
    expect(result.execution.records).toContainEqual(expect.objectContaining({ executor, status: "completed" }));
  });

});
