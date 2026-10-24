import { createExecutionRecord, repositoryScope } from "#src/application/analysis/execution-evidence.js";
import { stageExecutors } from "#src/application/analysis/stages.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";

const descriptions = {
  "client-test-layout": "Client and package test placement and mirrored source directories inspected; this proves file layout only and does not indicate that tests ran.",
  "client-test-tooling": "Client and package test config, setup-file presence, and dependency declarations and installed versions inspected; configuration was not executed and tests were not run.",
  "reference-structure": "Only required directories, closed boundaries, and configured feature entrypoints actually checked by STRUCTURE-002; this does not establish semantic correctness or general required-file coverage.",
  "source-directory": "Checks only the configured source directory path.",
  "file-lines": "Per-file traversal scope is not reported by this provider.",
  "test-only-public-export": "Entrypoint and consumer traversal scope is not reported by this provider.",
  "library-dependencies": "Checks package declarations and locally resolved installed versions only for active library integrations.",
  tsc: "Configured TypeScript projects were invoked; per-file coverage is unknown.",
};

function executorsFor(stage, { config, root }) {
  if (stage.id === "reference-structure" && config.architecture == null) return [];
  if (stage.id === "source-directory") {
    const directory = getRuleControl(config.rules, "STRUCTURE-001").options.directory ?? config.paths.source;
    if (!isRuleEnabled(config.rules, "STRUCTURE-001", directory, { root })) return [];
  }
  return stageExecutors(stage, config);
}

const pathEvidence = {
  "client-test-layout": "layout", "client-test-tooling": "tooling", "reference-structure": "reference",
};

function scopeFor(executor, context, evidence) {
  const { config } = context;
  const description = descriptions[executor.rule];
  if (pathEvidence[executor.rule]) {
    return { kind: "paths", paths: [], coverage: "unknown", description, ...evidence[pathEvidence[executor.rule]] };
  }
  if (executor.rule === "react-platform") return context.reactPlatformScope();
  if (executor.rule === "tsc") return { kind: "projects", paths: config.tools.typecheck.projects ?? [config.tools.typecheck.project].filter(Boolean), coverage: "unknown", description };
  return repositoryScope(description ?? (executor.provider === "knip" ? "Knip command outcome only; its per-path analysis scope is not reported." : "Provider invocation outcome only; its per-path analysis scope is not reported."));
}

/**
 * Adapt one synchronous provider, including failures and scope.
 * @returns {import("#src/application/analysis/stage-result.js").StageResult}
 */
export function runProviderStage(stage, context, run, { write = () => {} } = {}) {
  write(`\n=== ${stage.id} ===`);
  const evidence = {};
  let executors = [];
  let scopes = [];
  try {
    executors = executorsFor(stage, context);
    scopes = executors.map((executor) => scopeFor(executor, context, evidence));
    const value = run(evidence);
    const result = Array.isArray(value) ? { diagnostics: value } : value;
    if (!Array.isArray(result?.diagnostics)) throw new TypeError(`Provider ${stage.id} did not return diagnostics.`);
    const execution = executors.map((executor, index) => createExecutionRecord({ executor, status: "completed", scope: pathEvidence[executor.rule] ? scopeFor(executor, context, evidence) : scopes[index] }));
    if (result.scaffoldFiles?.length) write(`\n${result.scaffoldFiles.length} base files await implementation; these contain comments only.`);
    return { ...result, errors: [], execution };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      diagnostics: [], errors: [{ stage: stage.id, message }],
      execution: executors.map((executor, index) => createExecutionRecord({ executor, status: "failed",
        scope: { ...(scopes[index] ?? repositoryScope("Provider execution failed; analyzed scope is unknown.")), paths: [], coverage: "unknown" }, error: message })),
    };
  }
}
