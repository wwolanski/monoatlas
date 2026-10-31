import { createExecutionRecord, repositoryScope } from "#src/application/analysis/execution-evidence.js";
import { stageExecutors } from "#src/application/analysis/stages.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";

const descriptions = {
  "client-test-layout": "Client and package test files were checked for separation from source or for matching an existing source responsibility; this does not indicate that tests ran.",
  "client-test-required-files": "Required client test configuration and setup paths were checked for regular-file presence; configuration was not executed and tests were not run.",
  "client-test-tooling": "Test package declarations and installed versions were inspected; configuration was not executed and tests were not run.",
  "repository-symlink": "Inspected architecture and test paths were checked for symbolic links; RepoAtlas did not follow links.",
  "reference-structure": "Resolved required architecture paths, feature entrypoints, closed boundaries, feature names, and asset placement were checked independently; this does not establish semantic correctness.",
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

const pathScopedExecutors = new Set([
  "client-test-layout", "client-test-required-files", "client-test-tooling", "repository-symlink", "reference-structure",
]);

function scopeFor(executor, context) {
  const { config } = context;
  const description = descriptions[executor.rule];
  if (pathScopedExecutors.has(executor.rule)) {
    return { kind: "paths", paths: [], coverage: "unknown", description };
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
    scopes = executors.map((executor) => scopeFor(executor, context));
    const value = run(evidence);
    const result = Array.isArray(value) ? { diagnostics: value } : value;
    if (!Array.isArray(result?.diagnostics)) throw new TypeError(`Provider ${stage.id} did not return diagnostics.`);
    const execution = executors.map((executor, index) => {
      const { ruleId, ...identity } = executor;
      const observation = ruleId ? evidence[ruleId] : null;
      const scope = observation && Array.isArray(observation.paths) &&
        ["observed", "unknown"].includes(observation.coverage)
        ? { ...scopes[index], kind: "paths", paths: observation.paths, coverage: observation.coverage }
        : scopes[index];
      // Providers without per-rule observations keep their scope unknown; a
      // rule-specific observation can attribute the shared scan safely.
      return createExecutionRecord({ executor: identity, ruleId, status: "completed",
        scope: typeof evidence.scopeDescription === "string" ? { ...scope, description: evidence.scopeDescription } : scope });
    });
    if (result.scaffoldFiles?.length) write(`\n${result.scaffoldFiles.length} base files await implementation; these contain comments only.`);
    return { ...result, errors: [], execution };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      diagnostics: [], errors: [{ stage: stage.id, message }],
      execution: executors.map((executor, index) => {
        const { ruleId, ...identity } = executor;
        return createExecutionRecord({ executor: identity, ruleId, status: "failed",
          scope: { ...(scopes[index] ?? repositoryScope("Provider execution failed; analyzed scope is unknown.")), paths: [], coverage: "unknown" }, error: message });
      }),
    };
  }
}
