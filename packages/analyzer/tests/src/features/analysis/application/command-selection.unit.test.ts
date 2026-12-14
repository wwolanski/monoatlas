import { describe, expect, it } from "vitest";

import {
  isOwnerNativeCheckSelected,
  isRepositoryNativeCheckSelected,
  selectWorkspaceTools,
} from "#src/features/analysis/application/command-selection.js";
import { analysisStages, stageExecutorState } from "#src/features/analysis/application/stages.js";
import type { Executor } from "#src/features/analysis/domain/evidence-plan.types.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import inventory from "../../../../../../../scripts/baselines/analysis-parity-inventory.json" with { type: "json" };
import { explicitFixtureConfig } from "../../../../../../../tests/support/explicit-fixture-config.js";

type JsonObject = Record<string, unknown>;

interface StageConfig {
  tools: Record<string, { enabled: boolean }>;
  model: ReturnType<typeof resolveRepositoryModel>;
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asJsonObject(value: unknown, label: string): JsonObject {
  if (!isJsonObject(value)) throw new TypeError(`Expected ${label} to be an object`);
  return value;
}

function readStageTools(value: unknown): Record<string, { enabled: boolean }> {
  const rawTools = asJsonObject(asJsonObject(value, "tooling").tools, "tooling.tools");
  const tools: Record<string, { enabled: boolean }> = {};
  for (const name of ["eslint", "typecheck", "knip"]) {
    const enabled = asJsonObject(rawTools[name], `tooling.tools.${name}`).enabled;
    if (typeof enabled !== "boolean") throw new TypeError(`Expected tooling.tools.${name}.enabled to be a boolean`);
    tools[name] = { enabled };
  }
  return tools;
}

const config: StageConfig = (() => {
  const authored: unknown = explicitFixtureConfig({ tools: {
    eslint: { enabled: true }, typecheck: { enabled: true }, knip: { enabled: true },
  } });
  const authoredObject = asJsonObject(authored, "explicit repository fixture");
  const model = resolveRepositoryModel(authoredObject);
  return { model, tools: readStageTools(authoredObject.tooling) };
})();

describe("analysis command selection", () => {
  it("matches the recorded analysis stages and benchmark commands", () => {
    const commands = inventory.commands.map(({ id }) => id);
    expect(inventory.schema).toBe("monoatlas.analysis-parity-inventory/v1");
    expect(commands).toEqual(["check", "lint", "repo", "typecheck", "dead-code"]);
    expect(analysisStages.map(({ id, commands, tool }) => ({ id, commands, ...(tool ? { tool } : {}) })))
      .toEqual(inventory.stages);
    expect(new Set(analysisStages.flatMap(({ commands }) => commands))).toEqual(new Set(commands));
    const cases = inventory.requiredCases.map(({ id }) => id);
    expect(cases.length).toBeGreaterThan(0);
    expect(new Set(cases).size).toBe(cases.length);
    for (const workload of inventory.performanceWorkloads.filter(({ commands }) => commands)) {
      expect(workload.commands).toEqual(commands);
    }
    for (const workload of inventory.performanceWorkloads.filter(({ command }) => command)) {
      expect([...commands, "inspect", "context"]).toContain(workload.command);
    }
  });

  it.each(inventory.selectionCases)("selects consistent providers for $id", (entry) => {
    const { command, args, workspaceTools, repositoryNative, clientNative } = entry;
    expect(inventory.commands.map(({ id }) => id)).toContain(command);
    expect([...selectWorkspaceTools(command, args)].sort()).toEqual([...workspaceTools].sort());
    expect(isRepositoryNativeCheckSelected(command, args)).toBe(repositoryNative);
    expect(isOwnerNativeCheckSelected(command, args)).toBe(clientNative);
  });

  it.each(["--checks-only", "--eslint-only"])("excludes typecheck for check %s", (flag) => {
    const typecheck: Executor = { provider: "typescript", integration: "cli", rule: "tsc" };
    expect(stageExecutorState(typecheck, { config, command: "check", eslintArgs: [flag] }).selected).toBe(false);
  });

  it("selects the ESLint command and native lint checks independently", () => {
    const eslint: Executor = { provider: "eslint", integration: "command", rule: "eslint" };
    const native: Executor = { provider: "monoatlas", integration: "native", rule: "workspace-graph" };
    expect(stageExecutorState(eslint, { config, command: "check", eslintArgs: ["--eslint-only"] }).selected).toBe(true);
    expect(stageExecutorState(eslint, { config, command: "check", eslintArgs: ["--checks-only"] }).selected).toBe(false);
    expect(stageExecutorState(native, { config, command: "lint", eslintArgs: ["--checks-only"] }).selected).toBe(true);
    expect(stageExecutorState(native, { config, command: "lint", eslintArgs: ["--eslint-only"] }).selected).toBe(false);
  });

  it("honors a custom stage's declared command list without builtin native gating", () => {
    const custom: Executor = { provider: "custom", integration: "native", rule: "custom" };
    const stages: (typeof analysisStages)[number][] = [{ id: "custom-stage", commands: ["check", "lint"], executors: [custom] }];
    expect(stageExecutorState(custom, { config, command: "lint", eslintArgs: ["--eslint-only"] }, stages).selected).toBe(true);
  });
});
