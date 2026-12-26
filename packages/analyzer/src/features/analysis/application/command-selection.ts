import type { Executor } from "#src/features/analysis/domain/evidence-plan.types.js";
import { isSourceLintExecutor } from "#src/features/architecture/contracts.js";
import { lintToolForRuleExecutor } from "#src/features/architecture/primitives.js";

type StageSelection = { id: string; tool?: string; nativeChecks?: boolean };
const WORKSPACE_TOOL_NAMES = ["eslint", "typecheck", "knip"];

export function workspaceCommandFlags(eslintArgs: readonly string[] = []): { eslintOnly: boolean; checksOnly: boolean } {
  return {
    eslintOnly: eslintArgs.includes("--eslint-only"),
    checksOnly: eslintArgs.includes("--checks-only"),
  };
}

/** Resolve command and lint-selection flags once for every analysis boundary. */
export function selectWorkspaceTools(command: string, eslintArgs: readonly string[] = []): Set<string> {
  const { eslintOnly, checksOnly } = workspaceCommandFlags(eslintArgs);
  if (command === "lint" || command === "check") {
    if (checksOnly) return new Set<string>();
    return new Set(command === "lint" || eslintOnly ? ["eslint"] : WORKSPACE_TOOL_NAMES);
  }
  if (command === "typecheck") return new Set(["typecheck"]);
  if (command === "dead-code") return new Set(["knip"]);
  return new Set<string>();
}

export function isRepositoryNativeCheckSelected(command: string, eslintArgs: readonly string[] = []): boolean {
  return ["check", "repo", "lint"].includes(command) && !workspaceCommandFlags(eslintArgs).eslintOnly && !eslintArgs.includes("--fix");
}

export function isOwnerNativeCheckSelected(command: string, eslintArgs: readonly string[] = []): boolean {
  return ["check", "repo"].includes(command) && !workspaceCommandFlags(eslintArgs).eslintOnly;
}

export function workspaceToolForExecutor(executor: Executor): "eslint" | null {
  if (executor.provider === "oxlint" && executor.integration === "native" && executor.rule.startsWith("vitest/")) return "eslint";
  return lintToolForRuleExecutor(executor) ??
    (executor?.provider === "eslint" && executor?.integration === "command" && executor?.rule === "eslint" ? "eslint" : null);
}

/** Resolve control-coverage selection using the same policy as runtime execution. */
export function isStageExecutorSelected(stage: StageSelection, executor: Executor, command: string, eslintArgs: readonly string[] = []): boolean {
  if (stage.id === "lint") {
    if (isSourceLintExecutor(executor) && workspaceCommandFlags(eslintArgs).eslintOnly) return false;
    const workspaceTool = workspaceToolForExecutor(executor);
    return workspaceTool
      ? selectWorkspaceTools(command, eslintArgs).has(workspaceTool)
      : isRepositoryNativeCheckSelected(command, eslintArgs);
  }
  if (stage.tool) return selectWorkspaceTools(command, eslintArgs).has(stage.tool);
  return !stage.nativeChecks || isRepositoryNativeCheckSelected(command, eslintArgs);
}
