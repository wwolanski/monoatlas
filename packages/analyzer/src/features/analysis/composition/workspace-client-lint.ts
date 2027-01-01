import path from "node:path";

import { minimatch } from "minimatch";

import type { WorkspaceProject } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { analysisStages } from "#src/features/analysis/application/stages.js";
import { workspaceLintFlags } from "#src/features/analysis/application/workspace-arguments.js";
import { lintChangedFiles } from "#src/features/analysis/composition/incremental-lint.js";
import type { LintGroups, PreviousLint } from "#src/features/analysis/composition/incremental-lint.types.js";
import type { sourceLintInputs } from "#src/features/analysis/composition/source-lint-inputs.js";
import { recordClientExecution } from "#src/features/analysis/composition/workspace-client-execution.js";
import type { ClientAnalysis, ProjectedClientConfig } from "#src/features/analysis/composition/workspace-client.types.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import { lintProjectIndex } from "#src/features/analysis/infrastructure/eslint/lint-project-index.js";
import type { createWorkspaceClientLintSession } from "#src/features/analysis/infrastructure/eslint/workspace-client-lint.js";
import { providerCompatibilityIssue } from "#src/features/architecture/index.js";
import type { ResolvedRepositoryApplication } from "#src/features/architecture/index.js";

const TYPESCRIPT_EXTENSIONS = new Set([".cts", ".mts", ".ts", ".tsx"]);
const relative = (root: string, target: string) => path.relative(root, target).split(path.sep).join("/");

function matchesManifest(repositoryRoot: string, file: string, patterns: string[]) {
  const relativeFile = relative(repositoryRoot, file);
  return patterns.some((pattern) => minimatch(relativeFile, pattern, { dot: true }));
}


function unsupportedEslintArgs(eslintArgs: string[]) {
  const internal = new Set(["--checks-only", "--eslint-only", "--fix"]);
  return workspaceLintFlags(eslintArgs).filter((argument) => !internal.has(argument));
}


interface ClientLintContext {
  repositoryRoot: string;
  application: ResolvedRepositoryApplication;
  owner: NonNullable<ResolvedRepositoryApplication["owner"]>;
  clientConfig: ProjectedClientConfig;
  appProjects: WorkspaceProject[];
  clientFiles: string[];
  eslintArgs: string[];
  toolchain: Parameters<typeof providerCompatibilityIssue>[0];
  sourceLint: ReturnType<typeof sourceLintInputs> | undefined;
  timeout: number;
  previousLint: PreviousLint | undefined;
  lintSession: ReturnType<typeof createWorkspaceClientLintSession>;
  collectLintGroups: boolean | undefined;
  lintGroups: LintGroups;
  diagnostics: ClientAnalysis["diagnostics"];
  errors: ClientAnalysis["errors"];
  execution: ClientAnalysis["execution"];
  write: (message: string) => void;
  extensionPath: string | null | undefined;
}

export async function runClientLint({ repositoryRoot, application, owner, clientConfig, appProjects, clientFiles, eslintArgs, toolchain, sourceLint, timeout, previousLint, lintSession, collectLintGroups, lintGroups, diagnostics, errors, execution, write, extensionPath }: ClientLintContext): Promise<void> {
  const eslintExecutor = analysisStages.find((stage) => stage.id === "lint")!.executors
    .find(({ provider, integration, rule }) => provider === "eslint" && integration === "command" && rule === "eslint")!;
  const rejected = unsupportedEslintArgs(eslintArgs);
  const projectForFile = lintProjectIndex(repositoryRoot, appProjects, clientConfig);
  const manifest = clientConfig.typescript.manifest;
  const eligibleFiles = [];
  const unverifiedTypescript = [];
  for (const file of clientFiles) {
    if (!TYPESCRIPT_EXTENSIONS.has(path.extname(file).toLowerCase())) {
      eligibleFiles.push(file);
      continue;
    }
    if (!matchesManifest(repositoryRoot, file, manifest)) {
      unverifiedTypescript.push({ file, reason: "outside the declared typescript.manifest" });
      continue;
    }
    if (projectForFile.get(file) === null) {
      unverifiedTypescript.push({ file, reason: "in multiple explicit application-owned TypeScript projects" });
      continue;
    }
    if (!projectForFile.has(file)) {
      unverifiedTypescript.push({ file, reason: "outside every explicit application-owned TypeScript project" });
      continue;
    }
    eligibleFiles.push(file);
  }
  if (rejected.length) {
    const message = `Client ESLint does not support forwarded arguments: ${rejected.join(" ")}.`;
    errors.push({ stage: "eslint", message, owner });
    execution.push(recordClientExecution({ executor: eslintExecutor, application: { ...application, owner }, status: "failed",
      description: "ESLint arguments could not be applied by the project-specific API runner.", error: message }));
  } else if (clientConfig.tools.eslint.enabled === false) {
    execution.push(recordClientExecution({ executor: eslintExecutor, application: { ...application, owner }, status: "disabled",
      description: `ESLint is disabled for application ${application.id}.` }));
  } else if (providerCompatibilityIssue(toolchain, "eslint")) {
    const message = providerCompatibilityIssue(toolchain, "eslint")!;
    errors.push({ stage: "eslint", code: "unsupported-provider", message, owner });
    execution.push(recordClientExecution({ executor: eslintExecutor, application: { ...application, owner }, status: "failed",
      description: "ESLint could not run because the selected provider is unsupported.", error: message }));
  } else if (clientFiles.length === 0) {
    const message = `Inventory has no owned source files for application ${application.id}; ESLint scope is unknown.`;
    errors.push({ stage: "eslint", message, owner });
    execution.push(recordClientExecution({ executor: eslintExecutor, application: { ...application, owner }, status: "unknown",
      description: message }));
  } else {
    write(`\n=== eslint (${application.id}) ===`);
    const scopeMessages = [];
    for (const { file, reason } of unverifiedTypescript) {
      const relativeFile = relative(repositoryRoot, file);
      const message = `TypeScript file ${relativeFile} is ${reason}; it was not parsed by ESLint.`;
      scopeMessages.push(message);
      errors.push({ stage: "eslint", message, owner });
      execution.push(recordClientExecution({ executor: { provider: "typescript", integration: "project", rule: "typescript-project-membership" },
        application: { ...application, owner }, status: "unknown", paths: [relativeFile], description: message, error: message }));
    }
    const groups = new Map<WorkspaceProject | null, string[]>();
    const untypedFiles = eligibleFiles.filter((file) => !TYPESCRIPT_EXTENSIONS.has(path.extname(file).toLowerCase()));
    if (untypedFiles.length) groups.set(null, untypedFiles);
    for (const file of eligibleFiles.filter((entry) => TYPESCRIPT_EXTENSIONS.has(path.extname(entry).toLowerCase()))) {
      const project = projectForFile.get(file)!;
      if (!groups.has(project)) groups.set(project, []);
      groups.get(project)!.push(file);
    }
    const syntaxOnly = eslintArgs.includes("--eslint-only") ? [] : unverifiedTypescript
      .map(({ file }) => file).filter(file => sourceLint?.byFile[relative(repositoryRoot, file)]);
    const allErrors = [];
    const observedFiles = [];
    const expectedFiles = [...eligibleFiles];
    for (const [project, files] of groups) {
      const key = JSON.stringify([application.id, project?.path]);
      const lint = await lintChangedFiles(repositoryRoot, files, key, previousLint, (selected) => lintSession.lint({ sourceLint, applicationId: application.id,
        fix: eslintArgs.includes("--fix"),
        eslintOnly: eslintArgs.includes("--eslint-only"),
        extensionPath, typescriptProject: project ? relative(repositoryRoot, path.resolve(repositoryRoot, project.path)) : null,
        files: selected, timeoutMs: timeout }));
      if (collectLintGroups) lintGroups.set(key, lint);
      diagnostics.push(...lint.diagnostics);
      allErrors.push(...lint.errors);
      const failedRules = lint.execution.filter(({ status }) => status === "failed");
      if (failedRules.length) allErrors.push(`${failedRules.length} ESLint rule execution(s) failed for application ${application.id}.`);
      observedFiles.push(...lint.paths);
      for (const entry of lint.execution) {
        execution.push({ ...entry, owner: structuredClone(owner), scope: { ...entry.scope, paths: entry.scope?.paths ?? [] } });
      }
    }
    if (syntaxOnly.length) {
      const lint = await lintSession.lint({ applicationId: application.id, files: syntaxOnly, sourceLint,
        syntaxOnly: true, typescriptProject: null, timeoutMs: timeout });
      diagnostics.push(...lint.diagnostics);
      allErrors.push(...lint.errors);
      execution.push(...lint.execution.map(entry => ({ ...entry, owner: structuredClone(owner) })));
    }
    const observedSet = new Set(observedFiles);
    const missingResults = expectedFiles.filter((file) => !observedSet.has(file));
    if (missingResults.length) allErrors.push(`ESLint returned no file results for: ${missingResults.map((file) => relative(repositoryRoot, file)).join(", ")}.`);
    if (allErrors.length) errors.push({ stage: eslintArgs.includes("--fix") ? "eslint-fix" : "eslint", message: allErrors.join("\n"), owner });
    const unknownRules: boolean = execution.some((entry) => entry.owner && "applicationId" in entry.owner && entry.owner.applicationId === application.id &&
      entry.executor?.provider === "eslint" && (entry.status === "unknown" || entry.scope?.coverage === "unknown"));
    const status: ExecutionRecord["status"] = allErrors.length ? "failed" : scopeMessages.length || unknownRules ? "unknown" : "completed";
    const files = [...new Set(observedFiles)].map((file) => relative(repositoryRoot, file));
    execution.push(recordClientExecution({ executor: eslintExecutor, application: { ...application, owner }, status,
      paths: files, coverage: status === "completed" ? "observed" : "unknown",
      description: `ESLint returned results for ${files.length} inventory-owned files for application ${application.id}.`,
      ...((allErrors.length || scopeMessages.length) ? { error: [...allErrors, ...scopeMessages].join("\n") } : {}) }));
  }
}
