import path from "node:path";

import { runWorkspaceEslint } from "#src/infrastructure/eslint/workspace-lint.js";
import { runWorkspaceKnip } from "#src/infrastructure/knip/workspace-knip.js";
import { DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS, relativeWorkspacePath, workspaceToolConfig, workspaceToolStatusRecord } from "#src/infrastructure/repository/workspace-tool-support.js";
import { runWorkspaceTypecheck } from "#src/infrastructure/typescript/workspace-typecheck.js";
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

/** Compose the repository tool adapters for a workspace analysis command. */
export async function runWorkspaceTools({ root, config, inventory, graph, projects = null, timeoutMs = DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS, command = "check", eslintArgs = [], resolverContext, analysisScope, toolchain, extensionPath, write = () => {}, writeOutput = () => {} } = {}) {
  void graph; void resolverContext; void write; void writeOutput;
  if (typeof root !== "string" || !Array.isArray(inventory?.nodes)) throw new TypeError("Workspace tools require a root and resolved inventory nodes.");
  const absoluteRoot = path.resolve(root);
  const tooling = workspaceToolConfig(config);
  const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS;
  const selected = selectedTools(command, eslintArgs);
  const diagnostics = [];
  const errors = [];
  const execution = [];
  let projectGraph = { nodes: [], edges: [] };
  const limitations = [];
  const performance = { stages: [] };
  const measure = (name, run) => measureAnalysisStage(`tools:${name}`, run, performance.stages);
  const selectedIds = analysisScope && !analysisScope.full ? new Set(analysisScope.selectedWorkspaceIds) : null;
  const scopedInventory = selectedIds ? { ...inventory, nodes: inventory.nodes.filter((node) => selectedIds.has(node.id)),
    files: inventory.files.filter((file) => selectedIds.has(file.workspaceId)) } : inventory;
  const packageConfig = selectedIds ? { ...config, model: { ...config.model,
    packages: config.model.packages.filter((pkg) => selectedIds.has(pkg.workspaceId ?? pkg.owner?.workspaceId)) } } : config;
  const discovered = projects ? { projects, errors: [] } : discoverWorkspaceProjects({ root: absoluteRoot, config, inventory });
  for (const [tool, executor] of Object.entries({
    eslint: { provider: "eslint", integration: "command", rule: "eslint" },
    typecheck: { provider: "typescript", integration: "library", rule: "tsc" },
    knip: { provider: "knip", integration: "cli", rule: "knip" },
  })) {
    if (selected.has(tool)) continue;
    const flagSelection = eslintArgs.includes("--checks-only") || eslintArgs.includes("--eslint-only");
    execution.push(workspaceToolStatusRecord({ executor, owner: { kind: "repository" }, status: "not-selected", kind: "repository",
      description: `Tool was not selected for command "${command}"${flagSelection ? " by lint selection flags" : ""}.`,
      error: { kind: flagSelection ? "flag-selection" : "command-selection", message: `Not selected for ${command}.` } }));
  }
  if (!selected.size) limitations.push(`No workspace tools are selected for command "${command}".`);
  if (selected.has("typecheck")) {
    const result = measure("typecheck", () => runWorkspaceTypecheck(absoluteRoot, config, inventory, effectiveTimeoutMs, selectedIds, toolchain));
    diagnostics.push(...result.diagnostics); errors.push(...result.errors);
    execution.push(...result.records.map((record) => ({ ...record, ruleId: "TYPECHECK-001" }))); projectGraph = result.projects;
    if (result.errors.some(({ stage }) => stage === "typecheck")) limitations.push("TypeScript did not build or generate referenced project outputs; failed prerequisites remain visible.");
  }
  if (selected.has("eslint")) {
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
  const packageResult = await measure("packages", () => runWorkspacePackageAnalysis({ root: absoluteRoot, config: packageConfig, inventory: scopedInventory, projects: discovered.projects,
    command, eslintArgs, timeoutMs: effectiveTimeoutMs, toolchain, extensionPath }));
  diagnostics.push(...packageResult.diagnostics); errors.push(...packageResult.errors);
  execution.push(...packageResult.execution); limitations.push(...packageResult.limitations);
  if (selected.has("knip")) {
    const versionIssue = tooling.tools?.knip?.enabled === false ? null : providerCompatibilityIssue(toolchain, "knip");
    const result = versionIssue ? { diagnostics: [], errors: [{ stage: "knip", code: "unsupported-provider", message: versionIssue }],
      records: [workspaceToolStatusRecord({ executor: { provider: "knip", integration: "cli", rule: "knip" }, owner: { kind: "repository" },
        status: "failed", kind: "repository", description: versionIssue, error: { kind: "version", message: versionIssue } })] }
      : measure("knip", () => runWorkspaceKnip(absoluteRoot, config, inventory, effectiveTimeoutMs));
    diagnostics.push(...result.diagnostics); errors.push(...result.errors); execution.push(...result.records);
    limitations.push("Knip runs once at repository scope; its JSON diagnostics locate issues but a clean report cannot prove per-owner scanned-file coverage.");
  }
  execution.sort((a, b) => `${a.executor.provider}:${a.owner.kind}:${a.owner.applicationId ?? a.owner.packageId ?? a.owner.workspaceId ?? ""}:${a.executor.project ?? ""}`
    .localeCompare(`${b.executor.provider}:${b.owner.kind}:${b.owner.applicationId ?? b.owner.packageId ?? b.owner.workspaceId ?? ""}:${b.executor.project ?? ""}`));
  return { diagnostics, errors, execution, projects: projectGraph, limitations: [...new Set(limitations)], performance };
}
