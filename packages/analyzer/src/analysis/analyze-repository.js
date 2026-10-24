import { createResolverContext } from "#src/repository/resolver-context.js";
import {
  diagnosticsSummary,
} from "#src/domain/diagnostics/diagnostic.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";
import {
  createExecutionEvidence,
  createExecutionRecord,
} from "#src/analysis/execution-evidence.js";
import { runLint } from "#src/analysis/lint-runner.js";
import { repositoryControlCoverage } from "#src/analysis/control-coverage.js";
import { repositoryConfigurationScope, unavailableConfigurationScope } from "#src/analysis/configuration-scope.js";
import { loadConfig } from "#src/infrastructure/configuration/load-config.js";
import { checkFileLines } from "#src/providers/file-lines.js";
import { checkSourceDirectory } from "#src/providers/source-directory.js";
import { runKnip } from "#src/providers/knip.js";
import { runTypecheck } from "#src/providers/typecheck.js";
import { checkTestOnlyPublicExports } from "#src/providers/test-only-public-exports.js";
import { checkLibraryDependencies } from "#src/providers/library-dependencies.js";
import { checkReactPlatform, reactPlatformScope } from "#src/providers/react-platform.js";
import {
  lintMessageRegistry,
  mergeRuleRegistries,
  validateRuleConfiguration,
} from "#src/domain/rules/registry/index.js";
import { validateRepositoryLayout } from "#src/infrastructure/configuration/validate-layout.js";
import {
  loadWorkspaceCustomization,
} from "#src/infrastructure/extensions/load-extension.js";
import { resolveRepositoryRoot } from "#src/workspace/repository-root.js";
import { checkReferenceStructure } from "#src/providers/reference-structure.js";
import { checkClientTesting } from "#src/providers/client-testing.js";

function providerStage(name, run, diagnostics, errors, write, execution) {
  if (write) write(`\n=== ${name} ===`);
  try {
    diagnostics.push(...run());
    if (execution) {
      for (const item of [execution, ...(execution.additionalExecutions ?? [])]) {
        execution.ledger.records.push(createExecutionRecord({
          executor: item.executor,
          status: "completed",
          scope: item.scope,
        }));
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push({ stage: name, message });
    if (execution) {
      for (const item of [execution, ...(execution.additionalExecutions ?? [])]) {
        execution.ledger.records.push(createExecutionRecord({
          executor: item.executor,
          status: "failed",
          scope: { ...item.scope, coverage: "unknown", paths: [] },
          error: message,
        }));
      }
    }
  }
}

const repositoryScope = (description) => ({
  kind: "repository",
  paths: [],
  coverage: "unknown",
  description,
});

function executor(provider, integration, rule) {
  return { provider, integration, rule };
}

function enabledExecution(rules, ruleId, execution, ledger) {
  return getRuleControl(rules, ruleId).enabled
    ? { ...execution, ledger }
    : undefined;
}

function configurationFailure({ command, root, format, issues }) {
  const summary = diagnosticsSummary([]);
  return {
    apiVersion: "repoatlas.analysis/v1",
    ok: false, command, root, format, diagnostics: [], lintResults: [],
    errors: issues.map((issue) => ({ stage: "configuration", ...issue })),
    execution: createExecutionEvidence(),
    coverage: null,
    configuration: unavailableConfigurationScope(command),
    summary, providerSummary: summary,
  };
}

function workspaceLoadIssue(error, repositoryRoot) {
  const message = error instanceof Error ? error.message : String(error);
  if (!message.includes("Cannot find package '@repoatlas/analyzer")) {
    return {
      field: ".repoatlas/index.js",
      message,
    };
  }

  return {
    field: ".repoatlas/index.js",
    message:
      `${message}\n` +
      "The repository extension is loaded from the repository root, so Node " +
      "must be able to resolve the RepoAtlas package from that root.",
    hint:
      `Run \`npm install --save-dev @repoatlas/analyzer\` from \`${repositoryRoot}\` (not from a nested package such as \`client/\`), then run RepoAtlas again.`,
  };
}

/** Run repository checks without changing its configuration or writing terminal output. */
export async function analyzeRepository({
  root = process.cwd(),
  command = "check",
  eslintArgs = [],
  write = () => {},
  writeOutput = () => {},
} = {}) {
  if (!["check", "lint", "repo", "typecheck", "dead-code"].includes(command)) {
    throw new TypeError(`Unknown analysis command: ${command}`);
  }
  const resolverContext = createResolverContext();
  const repositoryRoot = resolveRepositoryRoot(root);
  let config;
  try {
    config = loadConfig(repositoryRoot);
  } catch (error) {
    const format = "text";
    return configurationFailure({
      command,
      root: repositoryRoot,
      format,
      issues: Array.isArray(error?.issues) && error.issues.length > 0
        ? error.issues
        : [{ field: ".repoatlas/config.yaml", message: error instanceof Error ? error.message : String(error) }],
      write,
    });
  }

  const format = config.tools.output.format;
  const layoutIssues = validateRepositoryLayout(config, { command });
  if (layoutIssues.length > 0) {
    return configurationFailure({
      command,
      root: repositoryRoot,
      format,
      issues: layoutIssues,
      write,
    });
  }

  let workspace;
  try {
    workspace = await loadWorkspaceCustomization(repositoryRoot);
  } catch (error) {
    return configurationFailure({
      command,
      root: repositoryRoot,
      format,
      issues: [workspaceLoadIssue(error, repositoryRoot)],
      write,
    });
  }
  let registry;
  try {
    registry = mergeRuleRegistries(
      lintMessageRegistry,
      workspace.extension.registry,
    );
    validateRuleConfiguration(registry, config.rules);
  } catch (error) {
    return configurationFailure({
      command,
      root: repositoryRoot,
      format,
      issues: [
        {
          field: ".repoatlas/config.yaml",
          message: error instanceof Error ? error.message : String(error),
        },
      ],
      write,
    });
  }
  const diagnostics = [];
  const scaffoldFiles = [];
  const errors = [];
  const execution = createExecutionEvidence();
  const lintResults = [];
  const lintDiagnostics = [];
  const textWrite = write;
  const textWriteOutput = writeOutput;

  if (["check", "lint", "repo"].includes(command)) {
    const shouldRunEslint = config.tools.eslint.enabled && command !== "repo";
    const shouldRunRepositoryChecks = !eslintArgs.includes("--eslint-only");
    if (!shouldRunEslint && !shouldRunRepositoryChecks) {
      textWrite("\n=== eslint (disabled) ===");
    } else {
      const lintArguments = !shouldRunEslint
        ? ["--checks-only", ...eslintArgs]
        : eslintArgs;
      try {
        const lintResult = runLint({
          root: repositoryRoot,
          maxOldSpaceSizeMb: config.tools.eslint.maxOldSpaceSizeMb,
          eslintArgs: lintArguments,
          extensionChecks: workspace.extension.checks,
          ruleControls: config.rules,
          registry,
          includeOutput: true,
          write: textWrite,
          writeOutput: textWriteOutput,
        });
        lintResults.push(...lintResult.results);
        lintDiagnostics.push(...lintResult.diagnostics);
        errors.push(...lintResult.errors);
        for (const result of lintResult.results) {
          const failure = lintResult.errors.find((item) => item.stage === result.name);
          if (result.name === "eslint") {
            execution.records.push(createExecutionRecord({
              executor: executor("eslint", "command", "eslint"),
              status: failure ? "failed" : "completed",
              scope: repositoryScope("ESLint command outcome only; per-rule and per-path coverage is unknown."),
              ...(failure ? { error: failure.message } : {}),
            }));
            continue;
          }

          const linkedExecutors = Object.values(registry)
            .flatMap((definitions) => Object.values(definitions))
            .flatMap((definition) => definition.executors ?? [])
            .filter((candidate) => candidate.rule === result.name);
          const uniqueExecutors = new Map(linkedExecutors.map((candidate) => [
            JSON.stringify({ provider: candidate.provider, integration: candidate.integration, rule: candidate.rule }),
            executor(candidate.provider, candidate.integration, candidate.rule),
          ]));
          for (const linkedExecutor of uniqueExecutors.values()) {
            execution.records.push(createExecutionRecord({
              executor: linkedExecutor,
              status: failure ? "failed" : "completed",
              scope: repositoryScope(`${result.name} command outcome only; per-rule and per-path coverage is unknown.`),
              ...(failure ? { error: failure.message } : {}),
            }));
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push({ stage: "lint", message });
        if (shouldRunEslint) {
          execution.records.push(createExecutionRecord({
            executor: executor("eslint", "command", "eslint"),
            status: "failed",
            scope: repositoryScope("ESLint command could not produce a command result; per-rule and per-path coverage is unknown."),
            error: message,
          }));
        } else if (lintArguments.includes("--checks-only")) {
          execution.records.push(createExecutionRecord({
            executor: executor("repoatlas", "repository-check", "type-locality"),
            status: "failed",
            scope: repositoryScope("Type-locality command could not produce a command result; per-rule and per-path coverage is unknown."),
            error: message,
          }));
        }
      }
    }
  }

  if (["check", "repo"].includes(command)) {
    if (Object.hasOwn(config.testing ?? {}, "client") || (config.testing?.packages?.length ?? 0) > 0) {
      const clientEvidence = {};
      const layoutExecution = enabledExecution(config.rules, "TEST-003", {
        executor: executor("repoatlas", "native", "client-test-layout"),
        scope: { kind: "paths", paths: [], coverage: "unknown", description: "Client and package test placement and mirrored source directories inspected; this proves file layout only and does not indicate that tests ran." },
      }, execution);
      const toolingExecution = enabledExecution(config.rules, "TEST-004", {
        executor: executor("repoatlas", "native", "client-test-tooling"),
        scope: { kind: "paths", paths: [], coverage: "unknown", description: "Client and package test config, setup-file presence, and dependency declarations and installed versions inspected; configuration was not executed and tests were not run." },
      }, execution);
      providerStage(
        "client-testing",
        () => checkClientTesting(config, { onEvidence: (name, evidence) => { clientEvidence[name] = evidence; } }),
        diagnostics,
        errors,
        textWrite,
        layoutExecution ? {
          ...layoutExecution,
          additionalExecutions: toolingExecution ? [toolingExecution] : [],
        } : toolingExecution ? { ...toolingExecution, additionalExecutions: [] } : undefined,
      );
      for (const record of execution.records.slice(-2)) {
        const name = record.executor.rule === "client-test-layout" ? "layout" : "tooling";
        if (!clientEvidence[name] || !["client-test-layout", "client-test-tooling"].includes(record.executor.rule)) continue;
        record.scope.paths = clientEvidence[name].paths;
        record.scope.coverage = clientEvidence[name].coverage;
      }
    }
    providerStage(
      "react-platform",
      () => checkReactPlatform({ root: repositoryRoot, paths: config.paths, ruleControls: config.rules }),
      diagnostics,
      errors,
      textWrite,
      enabledExecution(config.rules, "DEPS-007", {
        executor: executor("repoatlas", "native", "react-platform"),
        scope: reactPlatformScope({ root: repositoryRoot, paths: config.paths }),
      }, execution),
    );
    let referenceEvidence;
    providerStage(
      "reference-structure",
      () => checkReferenceStructure(config, { onEvidence: (evidence) => { referenceEvidence = evidence; } }),
      diagnostics,
      errors,
      textWrite,
      config.architecture === null || config.architecture === undefined
        ? undefined
        : enabledExecution(config.rules, "STRUCTURE-002", {
        executor: executor("repoatlas", "native", "reference-structure"),
        scope: {
          kind: "paths",
          paths: [],
          coverage: "unknown",
          description: "Only required directories, closed boundaries, and configured feature entrypoints actually checked by STRUCTURE-002; this does not establish semantic correctness or general required-file coverage.",
        },
      }, execution),
    );
    if (referenceEvidence) {
      const record = execution.records.at(-1);
      if (record?.executor.rule === "reference-structure") {
        record.scope.paths = referenceEvidence.paths;
        record.scope.coverage = referenceEvidence.coverage;
      }
    }
    providerStage(
      "source-directory",
      () =>
        checkSourceDirectory({
          root: repositoryRoot,
          defaultDirectory: config.paths.source,
          ruleControls: config.rules,
        }),
      diagnostics,
      errors,
      textWrite,
      (() => {
        const sourceDirectoryControl = getRuleControl(config.rules, "STRUCTURE-001");
        const sourceDirectory = sourceDirectoryControl.options.directory ?? config.paths.source;
        return isRuleEnabled(config.rules, "STRUCTURE-001", sourceDirectory, { root: repositoryRoot })
          ? enabledExecution(config.rules, "STRUCTURE-001", {
              executor: executor("repoatlas", "native", "source-directory"),
              scope: repositoryScope("Checks only the configured source directory path."),
            }, execution)
          : undefined;
      })(),
    );
    providerStage(
      "file-lines",
      () =>
        checkFileLines({
          root: repositoryRoot,
          ignores: config.ignores,
          ruleControls: config.rules,
        }),
      diagnostics,
      errors,
      textWrite,
      enabledExecution(config.rules, "QUALITY-001", {
        executor: executor("repoatlas", "native", "file-lines"),
        scope: repositoryScope("Per-file traversal scope is not reported by this provider."),
      }, execution),
    );
    providerStage(
      "test-public-api",
      () =>
        checkTestOnlyPublicExports({
          resolverContext,
          root: repositoryRoot,
          paths: config.paths,
          testing: config.testing,
          alias: config.alias,
          ignores: config.ignores,
          ruleControls: config.rules,
        }),
      diagnostics,
      errors,
      textWrite,
      enabledExecution(config.rules, "TEST-002", {
        executor: executor("repoatlas", "native", "test-only-public-export"),
        scope: repositoryScope("Entrypoint and consumer traversal scope is not reported by this provider."),
      }, execution),
    );
    providerStage(
      "library-dependencies",
      () => checkLibraryDependencies(config),
      diagnostics,
      errors,
      textWrite,
      enabledExecution(config.rules, "DEPS-006", {
        executor: executor("repoatlas", "native", "library-dependencies"),
        scope: repositoryScope("Checks package declarations and locally resolved installed versions only for active library integrations."),
      }, execution),
    );
  }

  if (
    config.tools.typecheck.enabled &&
    ["check", "typecheck"].includes(command)
  ) {
    providerStage(
      "typecheck",
      () =>
        runTypecheck({
          root: repositoryRoot,
          project: config.tools.typecheck.project,
          projects: config.tools.typecheck.projects,
          ruleControls: config.rules,
        }),
      diagnostics,
      errors,
      textWrite,
      enabledExecution(config.rules, "TYPECHECK-001", {
        executor: executor("typescript", "library", "tsc"),
        scope: {
          kind: "projects",
          paths: config.tools.typecheck.projects ?? [config.tools.typecheck.project].filter(Boolean),
          coverage: "unknown",
          description: "Configured TypeScript projects were invoked; per-file coverage is unknown.",
        },
      }, execution),
    );
  }

  if (config.tools.knip.enabled && ["check", "dead-code"].includes(command)) {
    const knipRules = [
      ["DEAD-001", "files"], ["DEAD-002", "exports"], ["DEAD-003", "types"],
      ["DEAD-004", "enumMembers"], ["DEAD-005", "duplicates"],
      ["DEPS-001", "dependencies"], ["DEPS-002", "devDependencies"],
      ["DEPS-003", "unlisted"], ["DEPS-004", "unresolved"], ["DEPS-005", "cycles"],
    ];
    const knipExecutions = knipRules
      .filter(([ruleId]) => getRuleControl(config.rules, ruleId).enabled)
      .map(([, rule]) => ({
        executor: executor("knip", "cli", rule),
        scope: repositoryScope("Knip command outcome only; its per-path analysis scope is not reported."),
      }));
    providerStage(
      "dead-code",
      () => {
        const result = runKnip({
          root: repositoryRoot,
          config: config.tools.knip.config,
          directory: config.tools.knip.directory,
          project: config.tools.knip.project,
          ruleControls: config.rules,
          ignores: config.ignores,
        });
        scaffoldFiles.push(...(result.scaffoldFiles ?? []));
        if (result.scaffoldFiles?.length) textWrite(`\n${result.scaffoldFiles.length} base files await implementation; these contain comments only.`);
        return result;
      },
      diagnostics,
      errors,
      textWrite,
      knipExecutions.length > 0 ? {
        executor: knipExecutions[0].executor,
        scope: knipExecutions[0].scope,
        additionalExecutions: knipExecutions.slice(1),
        ledger: execution,
      } : undefined,
    );
  }

  const providerSummary = diagnosticsSummary(diagnostics);
  diagnostics.unshift(...lintDiagnostics);
  const summary = diagnosticsSummary(diagnostics);
  return {
    apiVersion: "repoatlas.analysis/v1",
    ok: summary.errors === 0 && errors.length === 0 && lintResults.every((result) => result.status === 0),
    command, root: repositoryRoot, format, diagnostics, errors, lintResults, summary, providerSummary,
    execution,
    configuration: repositoryConfigurationScope(config, { command, eslintArgs }),
    scaffoldFiles,
    coverage: repositoryControlCoverage({ config, registry, execution, diagnostics, command, extension: workspace.extension }),
  };
}
