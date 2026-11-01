import { diagnosticsSummary } from "#src/domain/diagnostics/diagnostic.js";
import { deduplicateDiagnostics } from "#src/domain/diagnostics/deduplicate.js";
import { lintMessageRegistry, mergeRuleRegistries, validateRuleConfiguration } from "#src/domain/rules/registry/index.js";
import { createExecutionEvidence } from "#src/application/analysis/execution-evidence.js";
import { repositoryConfigurationScope, unavailableConfigurationScope } from "#src/application/analysis/configuration-scope.js";
import { stageSelected } from "#src/application/analysis/stages.js";
import { createPortAdapterGraph } from "#src/domain/architecture/port-adapter-relations.js";

function configurationFailure({ command, root, format, issues }) {
  const summary = diagnosticsSummary([]);
  return {
    apiVersion: "repoatlas.analysis/v1",
    ok: false, command, root, format, diagnostics: [], lintResults: [],
    errors: issues.map((issue) => ({ stage: "configuration", ...issue })),
    execution: createExecutionEvidence(),
    coverage: null,
    configuration: unavailableConfigurationScope(command),
    portsAndAdapters: createPortAdapterGraph(),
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
export async function analyzeRepository(operations, {
  root,
  command = "check",
  eslintArgs = [],
  scope,
  execution: executionOptions,
  cacheDirectory,
  signal,
  write = () => {},
  writeOutput = () => {},
} = {}) {
  if (!["check", "lint", "repo", "typecheck", "dead-code"].includes(command)) {
    throw new TypeError(`Unknown analysis command: ${command}`);
  }
  const { createResolverContext, resolveRepositoryRoot, loadConfig, validateRepositoryLayout, loadWorkspaceCustomization,
    repositoryControlCoverage, stages } = operations;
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

  if (config.configVersion === 2) {
    return operations.analyzeWorkspace({ root: repositoryRoot, config, command, eslintArgs, resolverContext, write, writeOutput,
      scope, execution: executionOptions, cacheDirectory, signal });
  }
  if (scope !== undefined || executionOptions !== undefined || cacheDirectory !== undefined || signal !== undefined) {
    return configurationFailure({ command, root: repositoryRoot, format: config.tools.output.format,
      issues: [{ field: "analysis", message: "Owner/affected scope, isolated execution, cancellation and import-syntax cache require repository configVersion: 2." }] });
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
  let ruleApplications;
  try {
    registry = mergeRuleRegistries(
      lintMessageRegistry,
      workspace.extension.registry,
    );
    validateRuleConfiguration(registry, config.rules);
    ruleApplications = operations.resolveRuleApplications?.({ config, registry }) ?? null;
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
  const providerDiagnostics = [];
  let portsAndAdapters = createPortAdapterGraph();
  const context = { root: repositoryRoot, config, command, eslintArgs, registry, workspace, resolverContext, ruleApplications };
  for (const stage of stages) {
    if (!stageSelected(stage, context)) continue;
    const result = await stage.run(context, { write, writeOutput });
    diagnostics.push(...result.diagnostics);
    errors.push(...result.errors);
    execution.records.push(...result.execution);
    scaffoldFiles.push(...(result.scaffoldFiles ?? []));
    lintResults.push(...(result.results ?? []));
    if (result.portsAndAdapters) portsAndAdapters = result.portsAndAdapters;
    if (stage.id !== "lint") providerDiagnostics.push(...result.diagnostics);
  }
  const uniqueDiagnostics = deduplicateDiagnostics(diagnostics);
  const providerSummary = diagnosticsSummary(deduplicateDiagnostics(providerDiagnostics));
  const summary = diagnosticsSummary(uniqueDiagnostics);
  return {
    apiVersion: "repoatlas.analysis/v1",
    ok: summary.errors === 0 && errors.length === 0 && lintResults.every((result) => result.status === 0),
    command, root: repositoryRoot, format, diagnostics: uniqueDiagnostics, errors, lintResults, summary, providerSummary,
    execution,
    configuration: repositoryConfigurationScope(config, { command, eslintArgs }),
    scaffoldFiles,
    portsAndAdapters,
    coverage: repositoryControlCoverage({ config, registry, execution, ruleApplications, diagnostics: uniqueDiagnostics, command, eslintArgs, extension: workspace.extension, stages }),
  };
}
