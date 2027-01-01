import path from "node:path";

import { selectWorkspaceTools, workspaceCommandFlags } from "#src/features/analysis/application/command-selection.js";
import type { ProviderContext, ProviderOutput, WorkspaceError, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { discoverWorkspaceProjects } from "#src/features/analysis/composition/operations/projects.js";
import { sourceLintInputs } from "#src/features/analysis/composition/source-lint-inputs.js";
import { runWorkspacePackageAnalysis } from "#src/features/analysis/composition/workspace-package-analysis.js";
import type { ToolOutput } from "#src/features/analysis/composition/workspace-tools.types.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import { runWorkspaceKnip } from "#src/features/analysis/infrastructure/knip/workspace-knip.js";
import { measureAnalysisStage } from "#src/features/analysis/infrastructure/repository/analysis-measurement.js";
import { discoverWorkspaceLintProject } from "#src/features/analysis/infrastructure/typescript/workspace-projects.js";
import { prepareWorkspaceTypecheck, runWorkspaceTypecheck } from "#src/features/analysis/infrastructure/typescript/workspace-typecheck.js";
import { providerCompatibilityIssue } from "#src/features/architecture/index.js";
import { resolveUiPolicies } from "#src/features/architecture/inspection.js";
import { DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS, relativeWorkspacePath, workspaceToolConfig, workspaceToolStatusRecord } from "#src/features/repository/observations.js";

export const WORKSPACE_TOOL_PARTS = Object.freeze([
  { id: "packages", errorId: "tools-packages", resultOrder: 2 },
  { id: "lint", errorId: "tools-eslint", resultOrder: 1 },
  { id: "knip", errorId: "tools-knip", resultOrder: 3 },
]);

type ToolsContext = Omit<ProviderContext, "projects" | "graph" | "analysisScope" | "toolchain"> & {
  projects?: ProviderContext["projects"] | null;
  graph?: ProviderContext["graph"];
  analysisScope?: ProviderContext["analysisScope"];
  toolchain?: object;
  toolPart?: string;
  ownerWorkspaceIds?: string[];
  consumerProjectsIndex?: Parameters<typeof runWorkspacePackageAnalysis>[0]["consumerProjectsIndex"];
};
interface TypecheckOutput {
  diagnostics: ProviderOutput["diagnostics"];
  errors: (WorkspaceError & { project?: string })[];
  records: WorkspaceRecord[];
  projects: object;
}
type ProjectReply = { error: { code: string; message: string } } | {
  error?: never;
  output: Pick<TypecheckOutput, "diagnostics" | "errors"> & { record: WorkspaceRecord };
};

function sortToolExecution(execution: WorkspaceRecord[]) {
  const key = ({executor, owner}: WorkspaceRecord) => {
    const identity: Owner = typeof owner === "string" ? { kind: owner } : owner ?? { kind: "repository" };
    return [executor.provider, identity.kind, identity.applicationId ?? identity.packageId ?? identity.workspaceId ?? "", executor.project ?? ""].join(":");
  };
  return execution.sort((a, b) => key(a).localeCompare(key(b)));
}

export function workspaceTypecheckPlan(context: ToolsContext): ReturnType<typeof prepareWorkspaceTypecheck> | null {
  if (!selectWorkspaceTools(context.command, context.eslintArgs).has("typecheck")) return null;
  const selectedWorkspaceIds = context.analysisScope && !context.analysisScope.full ? new Set(context.analysisScope.selectedWorkspaceIds) : null;
  return prepareWorkspaceTypecheck({ ...context, selectedWorkspaceIds });
}

function typecheckToolOutput({ diagnostics, errors, records, projects }: TypecheckOutput): ToolOutput {
  return { diagnostics, errors, projects, execution: records.map((record) => ({ ...record, ruleId: "TYPECHECK-001" })),
    limitations: errors.some(({ stage }) => stage === "typecheck")
      ? ["TypeScript did not build or generate referenced project outputs; failed prerequisites remain visible."] : [],
    performance: { stages: [] } };
}

export function workspaceTypecheckOutput(plan: TypecheckOutput & { jobs: { projectId: string; owner: Owner; paths: string[] }[] }, responses: ProjectReply[]): ToolOutput {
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

export function combineWorkspaceToolOutputs(parts: ToolOutput[]): ToolOutput {
  return { diagnostics: parts.flatMap(({ diagnostics }) => diagnostics), errors: parts.flatMap(({ errors }) => errors),
    execution: sortToolExecution(parts.flatMap(({ execution }) => execution)),
    projects: parts.find(({ projects }) => projects)?.projects ?? { nodes: [], edges: [] },
    limitations: [...new Set(parts.flatMap(({ limitations }) => limitations))],
    performance: { stages: parts.flatMap(({ performance }) => performance.stages) } };
}

function recordUnselectedTools(selected: Set<string>, selectionFlags: ReturnType<typeof workspaceCommandFlags>, command: string, execution: WorkspaceRecord[], limitations: string[]) {
  for (const [tool, executor] of Object.entries({
    eslint: { provider: "eslint", integration: "command", rule: "eslint" },
    typecheck: { provider: "typescript", integration: "cli", rule: "tsc" },
    knip: { provider: "knip", integration: "cli", rule: "knip" },
  })) {
    if (selected.has(tool)) continue;
    const flagSelection = selectionFlags.checksOnly || selectionFlags.eslintOnly;
    execution.push(workspaceToolStatusRecord({ executor, owner: { kind: "repository" }, status: "not-selected", kind: "repository",
      description: `Tool was not selected for command "${command}"${flagSelection ? " by lint selection flags" : ""}.`,
      error: { kind: flagSelection ? "flag-selection" : "command-selection", message: `Not selected for ${command}.` } }));
  }
  if (!selected.size) limitations.push(`No workspace tools are selected for command "${command}".`);
}

/** Compose the repository tool adapters for a workspace analysis command.
 */
export async function runWorkspaceTools({
  root, config, inventory, projects = null, timeoutMs = DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS,
  command = "check", eslintArgs = [], analysisScope, toolchain, extensionPath, toolPart = "all", ownerWorkspaceIds, consumerProjectsIndex, semanticPortTypes,
}: ToolsContext): Promise<ToolOutput> {
  if (typeof root !== "string" || !Array.isArray(inventory?.nodes)) throw new TypeError("Workspace tools require a root and resolved inventory nodes.");
  const absoluteRoot = path.resolve(root);
  const tooling = workspaceToolConfig(config);
  const uiPolicyApplications = config.model?.apiVersion === "monoatlas.repository-model/v1"
    ? resolveUiPolicies(config.model).applications : [];
  const sourceLint = config.model?.apiVersion === "monoatlas.repository-model/v1" && toolPart !== "knip"
    ? sourceLintInputs(config.model, inventory.files ?? [], inventory.directories) : undefined;
  const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS;
  const selected = selectWorkspaceTools(command, eslintArgs);
  const selectionFlags = workspaceCommandFlags(eslintArgs);
  const diagnostics = [];
  const errors = [];
  const execution: WorkspaceRecord[] = [];
  let projectGraph = null;
  const limitations: string[] = [];
  const performance: ToolOutput["performance"] = { stages: [] };
  const measure = <T>(name: string, run: () => T) => measureAnalysisStage(`tools:${name}`, run, performance.stages);
  const selectedIds = analysisScope && !analysisScope.full ? new Set(analysisScope.selectedWorkspaceIds) : null;
  const scopedInventory = selectedIds ? { ...inventory, nodes: inventory.nodes.filter((node) => selectedIds.has(node.id)),
    files: inventory.files.filter((file) => selectedIds.has(file.workspaceId)) } : inventory;
  const packageConfig = selectedIds ? { ...config, model: { ...config.model,
    packages: config.model.packages.filter((pkg) => selectedIds.has(pkg.workspaceId)) } } : config;
  const discovered = projects ? { projects, errors: [] } : discoverWorkspaceProjects({ root: absoluteRoot, config, inventory });
  const runs = (part: string) => toolPart === "all" || toolPart === part;
  if (runs("lint")) recordUnselectedTools(selected, selectionFlags, command, execution, limitations);
  if (runs("typecheck") && selected.has("typecheck")) {
    const result = typecheckToolOutput(measure("typecheck", () => runWorkspaceTypecheck(absoluteRoot, config, inventory, effectiveTimeoutMs, selectedIds, toolchain)));
    diagnostics.push(...result.diagnostics); errors.push(...result.errors);
    execution.push(...result.execution); projectGraph = result.projects; limitations.push(...result.limitations);
  }
  if (runs("lint") && selected.has("eslint")) {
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
        ...discovered.projects.map(({ path: projectPath, fileNames, workspaceId }) => ({ path: projectPath, workspaceId, files: fileNames.map((file) => relativeWorkspacePath(absoluteRoot, file)) })),
        ...(lintProject.files.length ? [{ path: tooling.typescript!.lintProject!, aggregate: true, files: lintProject.files.map((file) => relativeWorkspacePath(absoluteRoot, file)) }] : []),
      ];
      const result = await measure("eslint", async () => {
        const { runWorkspaceEslint } = await import("#src/features/analysis/infrastructure/eslint/workspace-lint.js");
        return runWorkspaceEslint({ root: absoluteRoot, tooling,
          inventory: { ...scopedInventory, applications: config.model?.applications ?? [],
            workspacePackages: (config.model?.packages ?? []).map(({ name, root }) => ({ name, root })) },
          uiPolicyApplications, sourceLint,
          projects: projectDescriptors, timeoutMs: effectiveTimeoutMs, fix: eslintArgs.includes("--fix"), eslintOnly: eslintArgs.includes("--eslint-only") });
      });
      diagnostics.push(...result.diagnostics); errors.push(...result.errors); execution.push(...result.records);
      limitations.push("Repository lint uses the core profile. Server source rules and consumer .monoatlas extensions run in each server owner context. Typed checks require an unambiguous owner project.");
    }
  }
  if (runs("packages")) {
    const packageResult = await measure("packages", () => runWorkspacePackageAnalysis({ root: absoluteRoot, config: packageConfig, inventory, uiPolicyApplications, sourceLint, ownerWorkspaceIds, consumerProjectsIndex, projects: discovered.projects,
      command, eslintArgs, timeoutMs: effectiveTimeoutMs, toolchain, extensionPath, semanticPortTypes }));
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
    if (tooling.respectGitignore !== false && tooling.tools?.knip?.enabled !== false) limitations.push("Knip's configured graph may include ignored files, which can affect findings about other files or dependencies.");
  }
  return { diagnostics, errors, execution: sortToolExecution(execution),
    projects: projectGraph ?? (toolPart === "all" ? { nodes: [], edges: [] } : null), limitations: [...new Set(limitations)], performance };
}
