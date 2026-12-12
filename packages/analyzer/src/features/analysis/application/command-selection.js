import { lintToolForRuleExecutor } from "#src/features/architecture/domain/lint-executor.js";

const WORKSPACE_TOOL_NAMES = ["eslint", "typecheck", "knip"];

export function workspaceCommandFlags(eslintArgs = []) {
  return {
    eslintOnly: eslintArgs.includes("--eslint-only"),
    checksOnly: eslintArgs.includes("--checks-only"),
  };
}

/** Resolve command and lint-selection flags once for every analysis boundary. */
export function selectWorkspaceTools(command, eslintArgs = []) {
  const { eslintOnly, checksOnly } = workspaceCommandFlags(eslintArgs);
  if (command === "lint" || command === "check") {
    if (checksOnly) return new Set();
    return new Set(command === "lint" || eslintOnly ? ["eslint"] : WORKSPACE_TOOL_NAMES);
  }
  if (command === "typecheck") return new Set(["typecheck"]);
  if (command === "dead-code") return new Set(["knip"]);
  return new Set();
}

export function isRepositoryNativeCheckSelected(command, eslintArgs = []) {
  return ["check", "repo", "lint"].includes(command) && !workspaceCommandFlags(eslintArgs).eslintOnly && !eslintArgs.includes("--fix");
}

export function isClientNativeCheckSelected(command, eslintArgs = []) {
  return ["check", "repo"].includes(command) && !workspaceCommandFlags(eslintArgs).eslintOnly;
}

export function workspaceToolForExecutor(executor) {
  return lintToolForRuleExecutor(executor) ??
    (executor?.provider === "eslint" && executor?.integration === "command" && executor?.rule === "eslint" ? "eslint" : null);
}

/** Resolve control-coverage selection using the same policy as runtime execution. */
export function isStageExecutorSelected(stage, executor, command, eslintArgs = []) {
  if (stage.id === "lint") {
    const workspaceTool = workspaceToolForExecutor(executor);
    return workspaceTool
      ? selectWorkspaceTools(command, eslintArgs).has(workspaceTool)
      : isRepositoryNativeCheckSelected(command, eslintArgs);
  }
  if (stage.tool) return selectWorkspaceTools(command, eslintArgs).has(stage.tool);
  return !stage.nativeChecks || isRepositoryNativeCheckSelected(command, eslintArgs);
}
