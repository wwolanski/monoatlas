import path from "node:path";

import { shouldRetryCompilerCold } from "#src/features/analysis/domain/compiler-retry.js";
import { resolveConsumerTypeScript } from "#src/features/analysis/infrastructure/adapters/out/typescript/consumer-compiler.js";
import { runWorkspaceTypecheckProject } from "#src/features/analysis/infrastructure/adapters/out/typescript/typecheck-project.js";
import { buildWorkspaceProjectGraph, workspaceReferenceOutputsExist } from "#src/features/analysis/infrastructure/adapters/out/typescript/workspace-projects.js";
import {
  absoluteWorkspaceNodeRoot, normalizeWorkspaceOwner, relativeWorkspacePath,
  workspaceOwnerForPath, workspaceToolConfig, workspaceToolErrorMessage, workspaceToolStatusRecord, walkWorkspaceSourceFiles,
} from "#src/features/repository/observations.js";
import { getRuleControl } from "#src/features/rules/controls.js";

const TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);
const SOURCE_EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);
const SKIP_DIRECTORIES = new Set([".git", ".monoatlas", "node_modules", "dist", "coverage", ".next", ".turbo"]);

function typecheckContext({ root, config, inventory, selectedWorkspaceIds = null, toolchain }) {
  const tooling = workspaceToolConfig(config);
  const tool = tooling.tools?.typecheck ?? {};
  const projectsInput = tool.projects ?? tooling.typescript?.projects ?? [];
  const records = [];
  const diagnostics = [];
  const errors = [];
  const typecheckExecutor = { provider: "typescript", integration: "cli", rule: "tsc" };
  const emptyProjects = { nodes: [], edges: [] };
  if (tool.enabled === false) return { diagnostics, errors, records: [{ executor: typecheckExecutor, owner: { kind: "repository" }, status: "disabled", scope: { kind: "projects", paths: [], projects: [], coverage: "unknown", description: "TypeScript checking is disabled." } }], projects: emptyProjects, jobs: [] };
  if (!projectsInput.length) {
    const message = "TypeScript checking has no explicitly configured projects.";
    errors.push({ stage: "typecheck", message });
    records.push(workspaceToolStatusRecord({ executor: typecheckExecutor, owner: { kind: "repository" }, status: "failed", kind: "projects", description: message, error: { kind: "configuration", message } }));
    return { diagnostics, errors, records, projects: emptyProjects, jobs: [] };
  }
  let graph;
  try {
    graph = buildWorkspaceProjectGraph(root, inventory, projectsInput, { allowPartial: true });
  } catch (error) {
    const message = workspaceToolErrorMessage(error);
    errors.push({ stage: "typecheck", message });
    records.push(workspaceToolStatusRecord({ executor: typecheckExecutor, owner: { kind: "repository" }, status: "failed", kind: "projects", description: message, error: { kind: "project-graph", message } }));
    return { diagnostics, errors, records, projects: emptyProjects, jobs: [] };
  }
  for (const failure of graph.errors) {
    const owner = failure.owner ?? { kind: "repository" };
    errors.push(failure);
    records.push(workspaceToolStatusRecord({ executor: { ...typecheckExecutor, project: failure.project }, owner,
      status: "failed", kind: "projects", projects: [failure.project], paths: [],
      description: failure.message, error: { kind: "project-graph", message: failure.message } }));
  }
  const nodes = [...graph.projects.values()].map((project) => ({ id: project.id, owner: normalizeWorkspaceOwner(project.ownerNode),
    files: project.files.map((file) => relativeWorkspacePath(root, file)).sort(), references: project.references }));
  const covered = new Set();
  const jobs = [];
  const compilerCache = new Map();
  for (const project of graph.projects.values()) {
    const owner = normalizeWorkspaceOwner(project.ownerNode);
    const app = config.model?.applications.find((entry) => entry.owner.workspaceId === project.ownerNode.workspaceId);
    const controls = { ...(tooling.rules ?? {}), ...(app?.rules ?? {}) };
    const typecheckControl = getRuleControl(controls, "TYPECHECK-001");
    const projectFiles = project.files.filter((file) => TS_EXTENSIONS.has(path.extname(file).toLowerCase()));
    for (const file of projectFiles) covered.add(file);
    if (selectedWorkspaceIds && !selectedWorkspaceIds.has(project.ownerNode.id)) {
      records.push(workspaceToolStatusRecord({ executor: { ...typecheckExecutor, project: project.id }, owner, status: "not-selected", kind: "projects", projects: [project.id],
        paths: [], description: "TypeScript project owner is outside the requested analysis scope." }));
      continue;
    }
    if (!typecheckControl.enabled) {
      records.push(workspaceToolStatusRecord({ executor: { ...typecheckExecutor, project: project.id }, owner, status: "disabled", kind: "projects", projects: [project.id],
        paths: projectFiles.map((file) => relativeWorkspacePath(root, file)), description: "TYPECHECK-001 is disabled for this project's owner." }));
      continue;
    }
    const identity = toolchain?.providers.find((entry) => entry.name === "typescript" && entry.project === project.id);
    if (identity && (identity.compatible === false || identity.status === "unavailable")) {
      const message = identity.error ?? `TypeScript ${identity.version} for ${project.id} is unsupported; expected ${identity.requiredRange}. Install a supported compiler before running analysis.`;
      errors.push({ stage: "typecheck", code: "unsupported-provider", message, owner, project: project.id });
      records.push(workspaceToolStatusRecord({ executor: { ...typecheckExecutor, project: project.id }, owner, status: "failed", kind: "projects", projects: [project.id],
        paths: [], description: message, error: { kind: "version", message } }));
      continue;
    }
    const missing = project.references.map((reference) => graph.projects.get(reference)).filter(Boolean).filter((reference) => workspaceReferenceOutputsExist(reference) === false);
    if (missing.length) {
      const message = `Referenced TypeScript declarations are missing for ${missing.map(({ id }) => id).join(", ")}; MonoAtlas does not build referenced projects.`;
      errors.push({ stage: "typecheck", message, owner, project: project.id });
      records.push(workspaceToolStatusRecord({ executor: { ...typecheckExecutor, project: project.id }, owner,
        status: "prerequisite-missing", kind: "projects", projects: [project.id], paths: projectFiles.map((file) => relativeWorkspacePath(root, file)), description: "No emit TypeScript check skipped because a referenced declaration prerequisite is missing.", error: { kind: "prerequisite", message } }));
      continue;
    }
    let compiler;
    try {
      compiler = resolveConsumerTypeScript(root, path.dirname(project.configPath), compilerCache);
    } catch (error) {
      const message = workspaceToolErrorMessage(error);
      errors.push({ stage: "typecheck", code: error.code ?? "typescript-dependency", message, owner, project: project.id });
      records.push(workspaceToolStatusRecord({ executor: { ...typecheckExecutor, project: project.id }, owner,
        status: "failed", kind: "projects", projects: [project.id], paths: [], description: message,
        error: { kind: "dependency", message } }));
      continue;
    }
    jobs.push({ projectId: project.id, configPath: project.configPath, options: project.parsed.options,
      references: project.references, owner, controls, severity: typecheckControl.severity,
      paths: projectFiles.map((file) => relativeWorkspacePath(root, file)), compiler,
      identity: identity ? { contentFingerprint: identity.contentFingerprint } : null });
  }
  for (const ownerNode of inventory.nodes.filter((node) => node.managed !== false)) {
    if (selectedWorkspaceIds && !selectedWorkspaceIds.has(ownerNode.id)) continue;
    const ignored = new Set((inventory.excluded ?? [])
      .filter((file) => file.workspaceId === ownerNode.id && file.reason === "configured-ignore")
      .map((file) => path.resolve(root, file.path)));
    const sourceTs = Array.isArray(inventory.files)
      ? inventory.files.filter((file) => file.workspaceId === ownerNode.id && TS_EXTENSIONS.has(path.extname(file.path).toLowerCase()))
        .map((file) => path.resolve(root, file.path))
      : walkWorkspaceSourceFiles(absoluteWorkspaceNodeRoot(root, ownerNode), SOURCE_EXTENSIONS, SKIP_DIRECTORIES)
        .filter((file) => TS_EXTENSIONS.has(path.extname(file).toLowerCase()) && workspaceOwnerForPath(root, inventory, file)?.id === ownerNode.id);
    const outside = sourceTs.filter((file) => !ignored.has(file) && !covered.has(file));
    if (outside.length) {
      const owner = normalizeWorkspaceOwner(ownerNode);
      const message = `TypeScript files are outside configured projects for owner ${ownerNode.id}: ${outside.map((file) => relativeWorkspacePath(root, file)).join(", ")}.`;
      errors.push({ stage: "typecheck", message, owner });
      records.push(workspaceToolStatusRecord({ executor: typecheckExecutor, owner, status: "unknown", kind: "paths", paths: outside.map((file) => relativeWorkspacePath(root, file)), description: "TypeScript files outside the configured project graph were not checked.", error: { kind: "scope", message } }));
    }
  }
  return { diagnostics, errors, records, jobs,
    projects: { nodes, edges: graph.edges.sort((a, b) => `${a.from}:${a.to}`.localeCompare(`${b.from}:${b.to}`)) } };
}

/** Prepare serializable project jobs and all graph-level prerequisite records. */
export function prepareWorkspaceTypecheck({ root, config, inventory, selectedWorkspaceIds = null, toolchain } = {}) {
  return typecheckContext({ root: path.resolve(root), config, inventory, selectedWorkspaceIds, toolchain });
}

/** Public-provider facade. The pool composes project jobs into its shared CPU budget. */
export function runWorkspaceTypecheck(root, config, inventory, timeoutMs, selectedWorkspaceIds = null, toolchain, options = {}) {
  const prepared = prepareWorkspaceTypecheck({ root, config, inventory, selectedWorkspaceIds, toolchain });
  const compiler = options.compiler ?? toolchain?.typescriptCompiler;
  const results = [];
  for (const job of prepared.jobs) {
    const startedAt = performance.now();
    let result = runWorkspaceTypecheckProject({ root, job, timeoutMs, compiler });
    if (shouldRetryCompilerCold({ providerId: "typecheck-project", attempt: 1, coldFallback: result.coldFallback === true })) {
      const remainingMs = Math.floor(timeoutMs - (performance.now() - startedAt));
      result = remainingMs > 0
        ? runWorkspaceTypecheckProject({ root, job, timeoutMs: remainingMs, compiler, cold: true })
        : timedOutColdFallback(job);
    }
    results.push(result);
  }
  return { ...prepared,
    diagnostics: [...prepared.diagnostics, ...results.flatMap((result) => result.diagnostics)],
    errors: [...prepared.errors, ...results.flatMap((result) => result.errors)],
    records: [...prepared.records, ...results.map((result) => result.record).filter(Boolean)],
    jobs: undefined };
}

function timedOutColdFallback(job) {
  const message = `TypeScript cold retry for ${job.projectId} had no time remaining.`;
  return { projectId: job.projectId, diagnostics: [], errors: [{ stage: "typecheck", message, owner: job.owner, project: job.projectId }],
    record: workspaceToolStatusRecord({ executor: { provider: "typescript", integration: "cli", rule: "tsc", project: job.projectId }, owner: job.owner,
      status: "timed-out", kind: "projects", projects: [job.projectId], paths: job.paths,
      description: "TypeScript cold retry exceeded the original project budget; coverage is incomplete.", error: { kind: "timeout", message } }) };
}
