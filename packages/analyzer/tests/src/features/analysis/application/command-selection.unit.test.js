import { describe, expect, it } from "vitest";

import {
  isClientNativeCheckSelected,
  isRepositoryNativeCheckSelected,
  selectWorkspaceTools,
} from "#src/features/analysis/application/command-selection.js";
import { stageExecutorState } from "#src/features/analysis/application/stages.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { explicitFixtureConfig } from "../../../../../../../tests/support/explicit-fixture-config.js";

const config = (() => {
  const authored = explicitFixtureConfig({ tools: {
    eslint: { enabled: true }, typecheck: { enabled: true }, knip: { enabled: true },
  } });
  const model = resolveRepositoryModel(authored);
  return { ...authored, model, tools: authored.tooling.tools };
})();

describe("analysis command selection", () => {
  it.each([
    ["check", [], ["eslint", "knip", "typecheck"], true, true],
    ["check", ["--checks-only"], [], true, true],
    ["check", ["--eslint-only"], ["eslint"], false, false],
    ["lint", [], ["eslint"], true, false],
    ["lint", ["--checks-only"], [], true, false],
    ["lint", ["--eslint-only"], ["eslint"], false, false],
    ["repo", [], [], true, true],
    ["repo", ["--eslint-only"], [], false, false],
    ["typecheck", [], ["typecheck"], false, false],
    ["dead-code", [], ["knip"], false, false],
  ])("selects consistent providers for %s %j", (command, args, expectedTools, repositoryChecks, clientChecks) => {
    expect([...selectWorkspaceTools(command, args)].sort()).toEqual(expectedTools);
    expect(isRepositoryNativeCheckSelected(command, args)).toBe(repositoryChecks);
    expect(isClientNativeCheckSelected(command, args)).toBe(clientChecks);
  });

  it.each(["--checks-only", "--eslint-only"])("excludes typecheck for check %s", (flag) => {
    const typecheck = { provider: "typescript", integration: "cli", rule: "tsc" };
    expect(stageExecutorState(typecheck, { config, command: "check", eslintArgs: [flag] }).selected).toBe(false);
  });

  it("selects the ESLint command and native lint checks independently", () => {
    const eslint = { provider: "eslint", integration: "command", rule: "eslint" };
    const native = { provider: "monoatlas", integration: "native", rule: "workspace-graph" };
    expect(stageExecutorState(eslint, { config, command: "check", eslintArgs: ["--eslint-only"] }).selected).toBe(true);
    expect(stageExecutorState(eslint, { config, command: "check", eslintArgs: ["--checks-only"] }).selected).toBe(false);
    expect(stageExecutorState(native, { config, command: "lint", eslintArgs: ["--checks-only"] }).selected).toBe(true);
    expect(stageExecutorState(native, { config, command: "lint", eslintArgs: ["--eslint-only"] }).selected).toBe(false);
  });

  it("honors a custom stage's declared command list without builtin native gating", () => {
    const custom = { provider: "custom", integration: "native", rule: "custom" };
    const stages = [{ id: "custom-stage", commands: ["check", "lint"], executors: [custom] }];
    expect(stageExecutorState(custom, { config, command: "lint", eslintArgs: ["--eslint-only"] }, stages).selected).toBe(true);
  });
});
