import { emptyStageResult } from "#src/application/analysis/stage-result.js";
import { runLint } from "#src/infrastructure/eslint/lint-runner.js";
import { createExecutionRecord, repositoryScope } from "#src/application/analysis/execution-evidence.js";
import { stageExecutors } from "#src/application/analysis/stages.js";

/** Preserve lint/check flag selection and its command-group failure boundary. */
export function runLintStage(stage, { root, config, command, eslintArgs, workspace, registry }, progress) {
  const shouldRunEslint = config.tools.eslint.enabled && command !== "repo";
  const shouldRunRepositoryChecks = !eslintArgs.includes("--eslint-only");
  if (!shouldRunEslint && !shouldRunRepositoryChecks) {
    progress.write("\n=== eslint (disabled) ===");
    return { ...emptyStageResult(), results: [] };
  }
  const lintArguments = shouldRunEslint ? eslintArgs : ["--checks-only", ...eslintArgs];
  const executors = stageExecutors(stage, config);
  try {
    return runLint({ root, maxOldSpaceSizeMb: config.tools.eslint.maxOldSpaceSizeMb,
      eslintArgs: lintArguments, extensionChecks: workspace.extension.checks,
      ruleControls: config.rules, registry, executors, includeOutput: true, ...progress });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Startup failure has no command outcomes; preserve the previous group boundary.
    const failedExecutors = executors.filter((executor) => executor.rule === (shouldRunEslint ? "eslint" : "type-locality"));
    return { diagnostics: [], errors: [{ stage: "lint", message }], results: [],
      execution: failedExecutors.map((executor) => createExecutionRecord({ executor, status: "failed",
        scope: repositoryScope(`${executor.rule} command could not produce a command result; per-rule and per-path coverage is unknown.`), error: message })) };
  }
}
