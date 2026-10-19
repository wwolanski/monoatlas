import {
  diagnosticsSummary,
} from "#src/core/diagnostic.js";
import { runLint } from "#src/analysis/lint-runner.js";
import { loadConfig } from "#src/config/load-config.js";
import { checkFileLines } from "#src/providers/file-lines.js";
import { checkSourceDirectory } from "#src/providers/source-directory.js";
import { runKnip } from "#src/providers/knip.js";
import { runTypecheck } from "#src/providers/typecheck.js";
import { checkTestOnlyPublicExports } from "#src/providers/test-only-public-exports.js";
import {
  lintMessageRegistry,
  mergeRuleRegistries,
  validateRuleConfiguration,
} from "#src/registry/index.js";
import { validateRepositoryLayout } from "#src/config/validate-layout.js";
import {
  loadWorkspaceCustomization,
} from "#src/workspace/workspace.js";
import { resolveRepositoryRoot } from "#src/workspace/repository-root.js";
import { checkReferenceStructure } from "#src/providers/reference-structure.js";

function providerStage(name, run, diagnostics, errors, write) {
  if (write) write(`\n=== ${name} ===`);
  try {
    diagnostics.push(...run());
  } catch (error) {
    errors.push({ stage: name, message: error instanceof Error ? error.message : String(error) });
  }
}

function configurationFailure({ command, root, format, issues }) {
  const summary = diagnosticsSummary([]);
  return {
    ok: false, command, root, format, diagnostics: [], lintResults: [],
    errors: issues.map((issue) => ({ stage: "configuration", ...issue })),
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
      issues: [
        {
          field: ".repoatlas/config.yaml",
          message: error instanceof Error ? error.message : String(error),
        },
      ],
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
  try {
    const registry = mergeRuleRegistries(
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
  const errors = [];
  const lintResults = [];
  let combinedLintSummary = null;
  const textWrite = write;
  const textWriteOutput = writeOutput;

  if (["check", "lint", "repo"].includes(command)) {
    const shouldRunEslint = config.tools.eslint.enabled && command !== "repo";
    const shouldRunRepositoryChecks = command !== "lint";
    if (!shouldRunEslint && !shouldRunRepositoryChecks) {
      textWrite("\n=== eslint (disabled) ===");
    } else {
      const lintArguments =
        command === "lint"
          ? ["--eslint-only", ...eslintArgs]
          : !shouldRunEslint
            ? ["--checks-only"]
            : eslintArgs;
      try {
        const lintResult = runLint({
          root: repositoryRoot,
          maxOldSpaceSizeMb: config.tools.eslint.maxOldSpaceSizeMb,
          eslintArgs: lintArguments,
          extensionChecks: workspace.extension.checks,
          ruleControls: config.rules,
          includeOutput: true,
          write: textWrite,
          writeOutput: textWriteOutput,
        });
        lintResults.push(...lintResult.results);
        combinedLintSummary = lintResult.combinedSummary;
      } catch (error) {
        errors.push({ stage: "lint", message: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  if (["check", "repo"].includes(command)) {
    providerStage("reference-structure", () => checkReferenceStructure(config), diagnostics, errors, textWrite);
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
    );
    providerStage(
      "test-public-api",
      () =>
        checkTestOnlyPublicExports({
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
    );
  }

  if (config.tools.knip.enabled && ["check", "dead-code"].includes(command)) {
    providerStage(
      "dead-code",
      () =>
        runKnip({
          root: repositoryRoot,
          config: config.tools.knip.config,
          directory: config.tools.knip.directory,
          project: config.tools.knip.project,
          ruleControls: config.rules,
          ignores: config.ignores,
        }),
      diagnostics,
      errors,
      textWrite,
    );
  }

  const providerSummary = diagnosticsSummary(diagnostics);
  const summary = combinedLintSummary ? {
    problems: providerSummary.problems + combinedLintSummary.problems,
    errors: providerSummary.errors + combinedLintSummary.errors,
    warnings: providerSummary.warnings + combinedLintSummary.warnings,
    info: providerSummary.info,
  } : providerSummary;
  return {
    ok: summary.errors === 0 && errors.length === 0 && lintResults.every((result) => result.status === 0),
    command, root: repositoryRoot, format, diagnostics, errors, lintResults, summary, providerSummary,
  };
}
