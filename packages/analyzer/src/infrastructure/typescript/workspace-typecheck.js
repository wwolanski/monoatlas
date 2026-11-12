import path from "node:path";

import { createDiagnostic } from "#src/domain/diagnostics/diagnostic.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";
import {
  absoluteWorkspaceNodeRoot, invokeWorkspaceTool, normalizeWorkspaceOwner, relativeWorkspacePath,
  workspaceOwnerForPath, workspaceToolConfig, workspaceToolErrorMessage, workspaceToolStatusRecord, walkWorkspaceSourceFiles,
} from "#src/infrastructure/repository/workspace-tool-support.js";
import { buildWorkspaceProjectGraph, resolveWorkspaceTsc, workspaceReferenceOutputsExist } from "#src/infrastructure/typescript/workspace-projects.js";
import { prepareTypecheckBuildInfo } from "#src/infrastructure/typescript/typecheck-cache.js";

const TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);
const SOURCE_EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);
const SKIP_DIRECTORIES = new Set([".git", ".repoatlas", "node_modules", "dist", "coverage", ".next", ".turbo"]);

function parseTypeScriptOutput(output, root, projectPath, version) {
  const diagnostics = [];
  let pending = null;
  const pattern = /^(?:(.+)\((\d+),(\d+)\): )?error TS(\d+): (.*)$/;
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(pattern);
    if (match) {
      if (pending) diagnostics.push(pending);
      pending = { fileName: match[1], line: match[2], column: match[3], code: match[4], message: match[5] };
    } else if (pending && line.trim()) pending.message += `\n${line}`;
  }
  if (pending) diagnostics.push(pending);
  return diagnostics.filter((entry) => Number(entry.code) !== 18003).map((entry) => createDiagnostic({
    ruleId: "TYPECHECK-001", capability: "code.types.valid", provider: { id: "typescript", rule: `TS${entry.code}`, version },
    severity: "error", certainty: "deterministic", message: entry.message,
    ...(entry.fileName ? { location: { file: relativeWorkspacePath(root, path.resolve(root, entry.fileName)), line: Number(entry.line), column: Number(entry.column) } } : {}),
    evidence: { code: Number(entry.code), project: projectPath }, fix: { available: false, automatic: false },
  }));
}

export function runWorkspaceTypecheck(root, config, inventory, timeoutMs, selectedWorkspaceIds = null, toolchain) {
  const tooling = workspaceToolConfig(config);
  const tool = tooling.tools?.typecheck ?? {};
  const projectsInput = tool.projects ?? tooling.typescript?.projects ?? [];
  const records = [];
  const diagnostics = [];
  const errors = [];
  const typecheckExecutor = { provider: "typescript", integration: "library", rule: "tsc" };
  const emptyProjects = { nodes: [], edges: [] };
  if (tool.enabled === false) return { diagnostics, errors, records: [{ executor: typecheckExecutor, owner: { kind: "repository" }, status: "disabled", scope: { kind: "projects", paths: [], projects: [], coverage: "unknown", description: "TypeScript checking is disabled." } }], projects: emptyProjects };
  if (!projectsInput.length) {
    const message = "TypeScript checking has no explicitly configured projects.";
    errors.push({ stage: "typecheck", message });
    records.push(workspaceToolStatusRecord({ executor: typecheckExecutor, owner: { kind: "repository" }, status: "failed", kind: "projects", description: message, error: { kind: "configuration", message } }));
    return { diagnostics, errors, records, projects: emptyProjects };
  }
  let graph;
  try {
    graph = buildWorkspaceProjectGraph(root, inventory, projectsInput, { allowPartial: true });
  } catch (error) {
    const message = workspaceToolErrorMessage(error);
    errors.push({ stage: "typecheck", message });
    records.push(workspaceToolStatusRecord({ executor: typecheckExecutor, owner: { kind: "repository" }, status: "failed", kind: "projects", description: message, error: { kind: "project-graph", message } }));
    return { diagnostics, errors, records, projects: emptyProjects };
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
      const message = `Referenced TypeScript declarations are missing for ${missing.map(({ id }) => id).join(", ")}; RepoAtlas does not build referenced projects.`;
      errors.push({ stage: "typecheck", message, owner, project: project.id });
      records.push(workspaceToolStatusRecord({ executor: { ...typecheckExecutor, project: project.id }, owner,
        status: "prerequisite-missing", kind: "projects", projects: [project.id], paths: projectFiles.map((file) => relativeWorkspacePath(root, file)), description: "No emit TypeScript check skipped because a referenced declaration prerequisite is missing.", error: { kind: "prerequisite", message } }));
      continue;
    }
    let buildInfo;
    try {
      const runtime = resolveWorkspaceTsc(project);
      buildInfo = prepareTypecheckBuildInfo({ root, project, runtime, identity });
      const args = [runtime.bin, "--pretty", "false", "--noEmit",
        ...(buildInfo.incremental ? ["--incremental", "--assumeChangesOnlyAffectDirectDependencies", "false"] : []),
        ...(buildInfo.incremental || project.parsed.options.incremental || project.parsed.options.composite ? ["--tsBuildInfoFile", buildInfo.filename] : []), "-p", project.id];
      const invoke = () => invokeWorkspaceTool(process.execPath, args, { root, timeoutMs, maxBuffer: 32 * 1024 * 1024 });
      let result = invoke();
      // A structurally damaged compiler state may cause an internal error.
      // Retry a cold compilation once; never retry timeouts or killed processes.
      if (buildInfo.restored && !result.timedOut && !result.signal && result.status !== 0 &&
          parseTypeScriptOutput(`${result.stdout ?? ""}\n${result.stderr ?? ""}`, root, project.id, runtime.version).length === 0) {
        buildInfo.discard();
        result = invoke();
      }
      if (result.timedOut) {
        const message = (result.stderr || result.stdout || `TypeScript timed out for ${project.id}.`).trim();
        errors.push({ stage: "typecheck", message, owner, project: project.id });
        records.push(workspaceToolStatusRecord({ executor: { ...typecheckExecutor, project: project.id }, owner, status: "timed-out", kind: "projects", projects: [project.id], paths: projectFiles.map((file) => relativeWorkspacePath(root, file)), description: "TypeScript project invocation timed out; coverage is incomplete.", error: { kind: "timeout", message, stdout: result.stdout ?? "", stderr: result.stderr ?? "" } }));
        continue;
      }
      const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
      if (result.signal || ![0, 1, 2].includes(result.status)) throw new Error(output || `TypeScript terminated (${result.signal ?? result.status}).`);
      const parsed = parseTypeScriptOutput(output, root, project.id, runtime.version);
      if (result.status !== 0 && parsed.length === 0) throw new Error(output || `TypeScript exited ${result.status} without diagnostics.`);
      buildInfo.commit();
      const found = parsed.filter((diagnostic) => {
        const file = diagnostic.location?.file;
        return !file || isRuleEnabled(controls, "TYPECHECK-001", file, { root });
      }).map((diagnostic) => ({ ...diagnostic, severity: typecheckControl.severity ?? diagnostic.severity }));
      diagnostics.push(...found);
      records.push(workspaceToolStatusRecord({ executor: { ...typecheckExecutor, project: project.id }, owner, status: "completed", kind: "projects", projects: [project.id], paths: projectFiles.map((file) => relativeWorkspacePath(root, file)), description: "Explicit TypeScript project checked with no emit." }));
    } catch (error) {
      const message = workspaceToolErrorMessage(error);
      errors.push({ stage: "typecheck", message, owner, project: project.id });
      records.push(workspaceToolStatusRecord({ executor: { ...typecheckExecutor, project: project.id }, owner, status: "failed", kind: "projects", projects: [project.id], paths: projectFiles.map((file) => relativeWorkspacePath(root, file)), description: "TypeScript project did not produce a complete result.", error: { kind: "execution", message } }));
    } finally { buildInfo?.close(); }
  }
  for (const ownerNode of inventory.nodes.filter((node) => node.managed !== false)) {
    if (selectedWorkspaceIds && !selectedWorkspaceIds.has(ownerNode.id)) continue;
    const sourceTs = Array.isArray(inventory.files)
      ? [...inventory.files, ...(inventory.excluded ?? []).filter((file) => file.reason === "configured-ignore")]
        .filter((file) => file.workspaceId === ownerNode.id && TS_EXTENSIONS.has(path.extname(file.path).toLowerCase())).map((file) => path.resolve(root, file.path))
      : walkWorkspaceSourceFiles(absoluteWorkspaceNodeRoot(root, ownerNode), SOURCE_EXTENSIONS, SKIP_DIRECTORIES)
        .filter((file) => TS_EXTENSIONS.has(path.extname(file).toLowerCase()) && workspaceOwnerForPath(root, inventory, file)?.id === ownerNode.id);
    const outside = sourceTs.filter((file) => !covered.has(file));
    if (outside.length) {
      const owner = normalizeWorkspaceOwner(ownerNode);
      const message = `TypeScript files are outside configured projects for owner ${ownerNode.id}: ${outside.map((file) => relativeWorkspacePath(root, file)).join(", ")}.`;
      errors.push({ stage: "typecheck", message, owner });
      records.push(workspaceToolStatusRecord({ executor: typecheckExecutor, owner, status: "unknown", kind: "paths", paths: outside.map((file) => relativeWorkspacePath(root, file)), description: "TypeScript files outside the configured project graph were not checked.", error: { kind: "scope", message } }));
    }
  }
  return { diagnostics, errors, records, projects: { nodes, edges: graph.edges.sort((a, b) => `${a.from}:${a.to}`.localeCompare(`${b.from}:${b.to}`)) } };
}
