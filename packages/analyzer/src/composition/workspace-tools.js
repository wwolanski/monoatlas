import path from "node:path";

import { runWorkspaceEslint } from "#src/infrastructure/eslint/workspace-lint.js";
import { runWorkspaceKnip } from "#src/infrastructure/knip/workspace-knip.js";
import { DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS, relativeWorkspacePath, workspaceToolConfig, workspaceToolStatusRecord } from "#src/infrastructure/repository/workspace-tool-support.js";
import { prepareWorkspaceTypecheck, runWorkspaceTypecheck } from "#src/infrastructure/typescript/workspace-typecheck.js";
import { discoverWorkspaceLintProject, discoverWorkspaceProjects } from "#src/infrastructure/typescript/workspace-projects.js";
import { runWorkspacePackageAnalysis } from "#src/composition/workspace-package-analysis.js";
import { measureAnalysisStage } from "#src/infrastructure/repository/analysis-measurement.js";
import { providerCompatibilityIssue } from "#src/domain/architecture/provider-compatibility.js";

function selectedTools(command, eslintArgs = []) {
  if (["lint", "check"].includes(command) && eslintArgs.includes("--eslint-only")) return new Set(["eslint"]);
  if (command === "lint") return new Set(eslintArgs.includes("--checks-only") ? [] : ["eslint"]);
  if (["lint", "check"].includes(command) && eslintArgs.includes("--checks-only")) return new Set();
  if (command === "typecheck") return new Set(["typecheck"]);
  if (command === "dead-code") return new Set(["knip"]);
  if (command === "check") return new Set(["eslint", "typecheck", "knip"]);
  return new Set();
}

function sortToolExecution(execution) {
  return execution.sort((a, b) => `${a.executor.provider}:${a.owner.kind}:${a.owner.applicationId ?? a.owner.packageId ?? a.owner.workspaceId ?? ""}:${a.executor.project ?? ""}`
    .localeCompare(`${b.executor.provider}:${b.owner.kind}:${b.owner.applicationId ?? b.owner.packageId ?? b.owner.workspaceId ?? ""}:${b.executor.project ?? ""}`));
}

export function workspaceTypecheckPlan(context) {
  if (!selectedTools(context.command, context.eslintArgs).has("typecheck")) return null;
  const selectedWorkspaceIds = context.analysisScope && !context.analysisScope.full ? new Set(context.analysisScope.selectedWorkspaceIds) : null;
  return prepareWorkspaceTypecheck({ ...context, selectedWorkspaceIds });
}

function typecheckToolOutput({ diagnostics, errors, records, projects }) {
  return { diagnostics, errors, projects, execution: records.map((record) => ({ ...record, ruleId: "TYPECHECK-001" })),
    limitations: errors.some(({ stage }) => stage === "typecheck")
      ? ["TypeScript did not build or generate referenced project outputs; failed prerequisites remain visible."] : [],
    performance: { stages: [] } };
}

export function workspaceTypecheckOutput(plan, responses) {
  const { diagnostics, errors, records, projects } = plan;
  for (const [index, response] of responses.entries()) {
    if (!response.error) {
      diagnostics.push(...response.output.diagnostics);
      errors.push(...response.output.errors);
      records.push(response.output.record);
      continue;
    }
    const { projectId, owner, paths } = plan.jobs[index];
    const { code, message } = response.error;
    errors.push({ stage: "typecheck", code, message, owner, project: projectId });
    records.push(workspaceToolStatusRecord({ executor: { provider: "typescript", integration: "cli", rule: "tsc", project: projectId }, owner,
      status: code === "PROVIDER_TIMEOUT" ? "timed-out" : code === "PROVIDER_CANCELLED" ? "cancelled" : "failed",
      kind: "projects", projects: [projectId], paths, description: message, error: { kind: code, message } }));
  }
  return typecheckToolOutput({ diagnostics, errors, records, projects });
}

export function combineWorkspaceToolOutputs(parts) {
  return { diagnostics: parts.flatMap(({ diagnostics }) => diagnostics), errors: parts.flatMap(({ errors }) => errors),
    execution: sortToolExecution(parts.flatMap(({ execution }) => execution)),
    projects: parts.find(({ projects }) => projects)?.projects ?? { nodes: [], edges: [] },
    limitations: [...new Set(parts.flatMap(({ limitations }) => limitations))],
    performance: { stages: parts.flatMap(({ performance }) => performance.stages) } };
}

/** Compose the repository tool adapters for a workspace analysis command. */
export async function runWorkspaceTools({ root, config, inventory, graph, projects = null, timeoutMs = DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS, command = "check", eslintArgs = [], resolverContext, analysisScope, toolchain, extensionPath, toolPart = "all", write = () => {}, writeOutput = () => {} } = {}) {
  void graph; void resolverContext; void write; void writeOutput;
  if (typeof root !== "string" || !Array.isArray(inventory?.nodes)) throw new TypeError("Workspace tools require a root and resolved inventory nodes.");
  const absoluteRoot = path.resolve(root);
  const tooling = workspaceToolConfig(config);
  const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS;
  const selected = selectedTools(command, eslintArgs);
  const diagnostics = [];
  const errors = [];
  const execution = [];
  let projectGraph = null;
  const limitations = [];
  const performance = { stages: [] };
  const measure = (name, run) => measureAnalysisStage(`tools:${name}`, run, performance.stages);
  const selectedIds = analysisScope && !analysisScope.full ? new Set(analysisScope.selectedWorkspaceIds) : null;
  const scopedInventory = selectedIds ? { ...inventory, nodes: inventory.nodes.filter((node) => selectedIds.has(node.id)),
    files: inventory.files.filter((file) => selectedIds.has(file.workspaceId)) } : inventory;
  const packageConfig = selectedIds ? { ...config, model: { ...config.model,
    packages: config.model.packages.filter((pkg) => selectedIds.has(pkg.workspaceId ?? pkg.owner?.workspaceId)) } } : config;
  const discovered = projects ? { projects, errors: [] } : discoverWorkspaceProjects({ root: absoluteRoot, config, inventory });
  const runs = (part) => toolPart === "all" || toolPart === part;
  if (runs("eslint")) for (const [tool, executor] of Object.entries({
    eslint: { provider: "eslint", integration: "command", rule: "eslint" },
    typecheck: { provider: "typescript", integration: "cli", rule: "tsc" },
    knip: { provider: "knip", integration: "cli", rule: "knip" },
  })) {
    if (selected.has(tool)) continue;
    const flagSelection = eslintArgs.includes("--checks-only") || eslintArgs.includes("--eslint-only");
    execution.push(workspaceToolStatusRecord({ executor, owner: { kind: "repository" }, status: "not-selected", kind: "repository",
      description: `Tool was not selected for command "${command}"${flagSelection ? " by lint selection flags" : ""}.`,
      error: { kind: flagSelection ? "flag-selection" : "command-selection", message: `Not selected for ${command}.` } }));
  }
  if (runs("eslint") && !selected.size) limitations.push(`No workspace tools are selected for command "${command}".`);
  if (runs("typecheck") && selected.has("typecheck")) {
    const result = typecheckToolOutput(await measure("typecheck", () => runWorkspaceTypecheck(absoluteRoot, config, inventory, effectiveTimeoutMs, selectedIds, toolchain)));
    diagnostics.push(...result.diagnostics); errors.push(...result.errors);
    execution.push(...result.execution); projectGraph = result.projects; limitations.push(...result.limitations);
  }
  if (runs("eslint") && selected.has("eslint")) {
    const versionIssue = providerCompatibilityIssue(toolchain, "eslint");
    if (tooling.tools?.eslint?.enabled === false) execution.push({ executor: { provider: "eslint", integration: "command", rule: "eslint" }, owner: { kind: "repository" }, status: "disabled", scope: { kind: "repository", paths: [], projects: [], coverage: "unknown", description: "ESLint is disabled." } });
    else if (versionIssue) {
      errors.push({ stage: "eslint", code: "unsupported-provider", message: versionIssue });
      execution.push(workspaceToolStatusRecord({ executor: { provider: "eslint", integration: "command", rule: "eslint" }, owner: { kind: "repository" },
        status: "failed", kind: "repository", description: versionIssue, error: { kind: "version", message: versionIssue } }));
    }
    else {
      const lintProject = discoverWorkspaceLintProject({ root: absoluteRoot, config });
      errors.push(...lintProject.errors);
      const projectDescriptors = [
        ...discovered.projects.map(({ path: projectPath, fileNames }) => ({ id: projectPath, files: fileNames.map((file) => relativeWorkspacePath(absoluteRoot, file)) })),
        ...(lintProject.files.length ? [{ id: tooling.typescript.lintProject, files: lintProject.files.map((file) => relativeWorkspacePath(absoluteRoot, file)) }] : []),
      ];
      const result = measure("eslint", () => runWorkspaceEslint({ root: absoluteRoot, inventory: scopedInventory, tooling, projects: projectDescriptors, timeoutMs: effectiveTimeoutMs, fix: eslintArgs.includes("--fix") }));
      diagnostics.push(...result.diagnostics); errors.push(...result.errors); execution.push(...result.records);
      limitations.push("Generic ESLint covers repository and server owners only; React-client owners use the client analyzer and package owners use the package policy projection. This executor emits only registry-mapped IDs, does not load consumer .repoatlas extensions, and does not apply owner-specific architecture rules.");
    }
  }
  if (runs("packages")) {
    const packageResult = await measure("packages", () => runWorkspacePackageAnalysis({ root: absoluteRoot, config: packageConfig, inventory: scopedInventory, projects: discovered.projects,
      command, eslintArgs, timeoutMs: effectiveTimeoutMs, toolchain, extensionPath }));
    diagnostics.push(...packageResult.diagnostics); errors.push(...packageResult.errors);
    execution.push(...packageResult.execution); limitations.push(...packageResult.limitations);
  }
  if (runs("knip") && selected.has("knip")) {
    const versionIssue = tooling.tools?.knip?.enabled === false ? null : providerCompatibilityIssue(toolchain, "knip");
    const result = versionIssue ? { diagnostics: [], errors: [{ stage: "knip", code: "unsupported-provider", message: versionIssue }],
      records: [workspaceToolStatusRecord({ executor: { provider: "knip", integration: "cli", rule: "knip" }, owner: { kind: "repository" },
        status: "failed", kind: "repository", description: versionIssue, error: { kind: "version", message: versionIssue } })] }
      : measure("knip", () => runWorkspaceKnip(absoluteRoot, config, inventory, effectiveTimeoutMs));
    diagnostics.push(...result.diagnostics); errors.push(...result.errors); execution.push(...result.records);
    limitations.push("Knip runs once at repository scope; its JSON diagnostics locate issues but a clean report cannot prove per-owner scanned-file coverage.");
  }
  return { diagnostics, errors, execution: sortToolExecution(execution),
    projects: projectGraph ?? (toolPart === "all" ? { nodes: [], edges: [] } : null), limitations: [...new Set(limitations)], performance };
}
