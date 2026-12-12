import { workspaceEslintArgumentError } from "#src/features/analysis/application/analyze-workspace.js";
import { createExecutionEvidence } from "#src/features/analysis/domain/execution-evidence.js";
import { createPortAdapterGraph } from "#src/features/architecture/domain/port-adapter-relations.js";
import { diagnosticsSummary } from "#src/features/diagnostics/domain/diagnostic.js";

function configurationFailure({ command, root, format = "text", issues }) {
  const summary = diagnosticsSummary([]);
  return {
    apiVersion: "monoatlas.analysis/v2",
    ok: false,
    status: "error",
    command,
    root,
    format,
    diagnostics: [],
    errors: issues.map((issue) => ({ stage: "configuration", ...issue })),
    lintResults: [],
    summary,
    providerSummary: summary,
    execution: { ...createExecutionEvidence(), apiVersion: "monoatlas.execution/v2" },
    coverage: null,
    configuration: { status: "invalid", fingerprint: null },
    repository: null,
    limitations: [],
    unknown: [],
    freshness: { status: "unknown", fingerprint: null },
    performance: { apiVersion: "monoatlas.analysis-performance/v1", stages: [], counts: {}, inputFingerprint: null },
    portsAndAdapters: createPortAdapterGraph(),
  };
}

/**
 * @param {{
 *   createResolverContext: () => object,
 *   resolveRepositoryRoot: (root: string) => string,
 *   loadConfig: (root: string) => object,
 *   validateTypeScript: import("#src/features/analysis/application/ports/out/typescript-validation-port.js").TypeScriptValidationPort,
 *   loadWorkspaceCustomization: (root: string) => Promise<object>,
 *   analyzeWorkspace: (context: object) => Promise<object>
 * }} operations
 *
 * @param {object} [options]
 * Analyze the canonical repository model through one owner-aware execution flow.
 */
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
  const { createResolverContext, resolveRepositoryRoot, loadConfig, validateTypeScript, loadWorkspaceCustomization, analyzeWorkspace } = operations;
  const resolverContext = createResolverContext();
  const repositoryRoot = resolveRepositoryRoot(root);
  let config;
  try {
    config = loadConfig(repositoryRoot);
  } catch (error) {
    return configurationFailure({ command, root: repositoryRoot,
      issues: Array.isArray(error?.issues) && error.issues.length > 0
        ? error.issues
        : [{ field: ".monoatlas/config.yaml", message: error instanceof Error ? error.message : String(error) }],
      write });
  }

  try {
    if (!workspaceEslintArgumentError(command, eslintArgs)) validateTypeScript?.validate({ root: repositoryRoot, config, command });
  } catch (error) {
    return configurationFailure({ command, root: repositoryRoot, format: config.tooling?.tools?.output?.format,
      issues: [{ stage: "typecheck", code: error.code, field: error.field,
        requiredVersion: error.requiredVersion, actualVersion: error.actualVersion, message: error.message }] });
  }

  let customization;
  try {
    customization = await loadWorkspaceCustomization(repositoryRoot);
  } catch (error) {
    return configurationFailure({ command, root: repositoryRoot, format: config.tooling?.tools?.output?.format,
      issues: [{ field: ".monoatlas/index.js", message: error instanceof Error ? error.message : String(error),
        ...(typeof error?.hint === "string" ? { hint: error.hint } : {}) }] });
  }

  if (typeof analyzeWorkspace !== "function") {
    throw new TypeError("Canonical repository analysis requires the workspace analyzer composition.");
  }
  return analyzeWorkspace({ root: repositoryRoot, config, command, eslintArgs, resolverContext, write, writeOutput,
    extension: customization.extension, extensionPath: customization.entryPath,
    scope, execution: executionOptions, cacheDirectory, signal });
}
