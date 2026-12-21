import type { AnalysisIssue, ConfigurationFailure } from "#src/features/analysis/application/analyze-repository.types.js";
import type { TypeScriptValidationPort } from "#src/features/analysis/application/ports/out/types/typescript-validation-port.js";
import type { WorkspaceConfig, WorkspaceContext } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { workspaceEslintArgumentError } from "#src/features/analysis/application/workspace-arguments.js";
import { createExecutionEvidence } from "#src/features/analysis/domain/execution-evidence.js";
import type { AnalysisOptions, AnalysisReport } from "#src/features/analysis/domain/run-options.types.js";
import { createPortAdapterGraph } from "#src/features/architecture/index.js";
import { diagnosticsSummary } from "#src/features/diagnostics/index.js";

interface FailureInput {
  command: AnalysisReport["command"];
  root: string;
  format?: string;
  issues: readonly AnalysisIssue[];
}

export function configurationFailure({ command, root, format = "text", issues }: FailureInput): ConfigurationFailure {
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

interface RepositoryOperations {
  createResolverContext: () => object;
  resolveRepositoryRoot: (root?: string) => string;
  loadConfig: (root: string) => WorkspaceConfig;
  validateTypeScript?: TypeScriptValidationPort;
  loadWorkspaceCustomization: (root: string) => Promise<{ extension: WorkspaceContext["extension"]; entryPath: string }>;
}

interface LoadedRepository extends WorkspaceContext {
  apiVersion?: never;
  resolverContext: object;
  eslintArgs: string[];
  write: NonNullable<AnalysisOptions["write"]>;
  writeOutput: NonNullable<AnalysisOptions["writeOutput"]>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIssue(value: unknown): value is AnalysisIssue {
  return isObject(value) && typeof value.message === "string"
    && (value.code === undefined || typeof value.code === "string")
    && (value.field === undefined || typeof value.field === "string")
    && (value.stage === undefined || typeof value.stage === "string")
    && (value.hint === undefined || typeof value.hint === "string")
    && (value.requiredVersion === undefined || typeof value.requiredVersion === "string")
    && (value.actualVersion == null || typeof value.actualVersion === "string");
}

/** Analyze the canonical repository model through one owner-aware execution flow. */
export async function loadRepository(operations: RepositoryOperations, {
  root,
  command = "check",
  eslintArgs = [],
  scope,
  execution: executionOptions,
  cacheDirectory,
  signal,
  write = () => {},
  writeOutput = () => {},
}: AnalysisOptions = {}): Promise<LoadedRepository | ConfigurationFailure> {
  if (!["check", "lint", "repo", "typecheck", "dead-code"].includes(command)) {
    throw new TypeError(`Unknown analysis command: ${command}`);
  }
  const { createResolverContext, resolveRepositoryRoot, loadConfig, validateTypeScript, loadWorkspaceCustomization } = operations;
  const resolverContext = createResolverContext();
  const repositoryRoot = resolveRepositoryRoot(root);
  let config: WorkspaceConfig;
  try {
    config = loadConfig(repositoryRoot);
  } catch (error) {
    return configurationFailure({ command, root: repositoryRoot,
      issues: isObject(error) && Array.isArray(error.issues) && error.issues.length > 0 && error.issues.every(isIssue)
        ? error.issues
        : [{ field: ".monoatlas/config.yaml", message: error instanceof Error ? error.message : String(error) }] });
  }

  try {
    if (!workspaceEslintArgumentError(command, eslintArgs)) validateTypeScript?.validate({ root: repositoryRoot, config, command });
  } catch (error) {
    const issue: AnalysisIssue = isIssue(error) ? error : { message: error instanceof Error ? error.message : String(error) };
    return configurationFailure({ command, root: repositoryRoot, format: config.tooling?.tools?.output?.format,
      issues: [{ stage: "typecheck", code: issue.code, field: issue.field,
        requiredVersion: issue.requiredVersion, actualVersion: issue.actualVersion, message: issue.message }] });
  }

  let customization;
  try {
    customization = await loadWorkspaceCustomization(repositoryRoot);
  } catch (error) {
    return configurationFailure({ command, root: repositoryRoot, format: config.tooling?.tools?.output?.format,
      issues: [{ field: ".monoatlas/index.js", message: error instanceof Error ? error.message : String(error),
        ...(isObject(error) && typeof error.hint === "string" ? { hint: error.hint } : {}) }] });
  }

  return { root: repositoryRoot, config, command, eslintArgs, resolverContext, write, writeOutput,
    extension: customization.extension, extensionPath: customization.entryPath,
    scope, execution: executionOptions, cacheDirectory, signal };
}
