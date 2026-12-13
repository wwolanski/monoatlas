import path from "node:path";

import type { Owner } from "#src/features/analysis/domain/evidence-plan.js";
import { prepareTypecheckBuildInfo } from "#src/features/analysis/infrastructure/typescript/typecheck-cache.js";
import type { CompilerRuntime } from "#src/features/analysis/infrastructure/typescript/typecheck-cache.js";
import { CONSUMER_TYPESCRIPT_VERSION } from "#src/features/architecture/primitives.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { invokeWorkspaceTool, relativeWorkspacePath, workspaceToolErrorMessage, workspaceToolStatusRecord } from "#src/features/repository/observations.js";

interface ProjectResult {
  projectId: string;
  diagnostics: ReturnType<typeof createDiagnostic>[];
  errors: { stage: string; message: string; owner: Owner; project: string }[];
  coldFallback?: boolean;
  record?: ReturnType<typeof workspaceToolStatusRecord<
    { provider: string; integration: string; rule: string; project: string }, Owner,
    { kind: string; message: string; stdout?: string; stderr?: string }
  >>;
}

export interface TypecheckJob {
  projectId: string;
  configPath?: string;
  options: { incremental?: boolean; composite?: boolean };
  references: string[];
  owner: Owner;
  controls: object;
  severity?: "error" | "warning" | "info" | null;
  paths: string[];
  compiler?: CompilerRuntime;
  identity: { contentFingerprint?: string | null } | null;
  context?: { cold?: boolean };
}

function parseTypeScriptOutput(output: string, root: string, projectPath: string, version: string) {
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

/** Run one serializable project plan in a provider worker. */
export function runWorkspaceTypecheckProject({ root, job, timeoutMs, compiler, cold = job?.context?.cold === true }: { root: string; job: TypecheckJob; timeoutMs?: number; compiler?: CompilerRuntime; cold?: boolean }): ProjectResult {
  root = path.resolve(root);
  const projectId = job?.projectId;
  if (!projectId) throw new TypeError("TypeScript project worker requires a project plan.");
  compiler ??= job.compiler;
  const project = { id: projectId, configPath: job.configPath ?? path.resolve(root, projectId), parsed: { options: job.options }, references: job.references };
  let buildInfo;
  try {
    if (!compiler?.binary || compiler.version !== CONSUMER_TYPESCRIPT_VERSION) throw new Error(`A verified TypeScript ${CONSUMER_TYPESCRIPT_VERSION} compiler binary was not provided.`);
    buildInfo = prepareTypecheckBuildInfo({ root, project, runtime: compiler, identity: job.identity, cold });
    const args = ["--pretty", "false", "--noEmit",
      ...(buildInfo.incremental ? ["--incremental", "--assumeChangesOnlyAffectDirectDependencies", "false"] : []),
      ...(buildInfo.incremental || project.parsed.options.incremental || project.parsed.options.composite ? ["--tsBuildInfoFile", buildInfo.filename] : []), "-p", project.id];
    const result = invokeWorkspaceTool(compiler.binary, args, { root, timeoutMs, maxBuffer: 32 * 1024 * 1024 });
    if (!cold && buildInfo.restored && !("timedOut" in result && result.timedOut) && !result.signal && result.status !== 0 &&
        parseTypeScriptOutput(`${result.stdout ?? ""}\n${result.stderr ?? ""}`, root, project.id, compiler.version).length === 0) {
      buildInfo.discard();
      return { projectId, diagnostics: [], errors: [], coldFallback: true };
    }
    if ("timedOut" in result && result.timedOut) {
      const message = (result.stderr || result.stdout || `TypeScript timed out for ${project.id}.`).trim();
      return { projectId, diagnostics: [], errors: [{ stage: "typecheck", message, owner: job.owner, project: project.id }],
        record: workspaceToolStatusRecord({ executor: { provider: "typescript", integration: "cli", rule: "tsc", project: project.id }, owner: job.owner,
          status: "timed-out", kind: "projects", projects: [project.id], paths: job.paths,
          description: "TypeScript project invocation timed out; coverage is incomplete.", error: { kind: "timeout", message, stdout: result.stdout ?? "", stderr: result.stderr ?? "" } }) };
    }
    const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
    if (result.signal || result.status === null || ![0, 1, 2].includes(result.status)) throw new Error(output || `TypeScript terminated (${result.signal ?? result.status}).`);
    const parsed = parseTypeScriptOutput(output, root, project.id, compiler.version);
    if (result.status !== 0 && parsed.length === 0) throw new Error(output || `TypeScript exited ${result.status} without diagnostics.`);
    buildInfo.commit();
    const diagnostics = parsed.filter((diagnostic) => {
      const file = diagnostic.location?.file;
      return !file || isRuleEnabled(job.controls, "TYPECHECK-001", file, { root });
    }).map((diagnostic) => ({ ...diagnostic, severity: job.severity ?? diagnostic.severity }));
    return { projectId, diagnostics, errors: [], record: workspaceToolStatusRecord({
      executor: { provider: "typescript", integration: "cli", rule: "tsc", project: project.id }, owner: job.owner,
      status: "completed", kind: "projects", projects: [project.id], paths: job.paths,
      description: "Explicit TypeScript project checked with no emit.",
    }) };
  } catch (error) {
    const message = workspaceToolErrorMessage(error);
    return { projectId, diagnostics: [], errors: [{ stage: "typecheck", message, owner: job.owner, project: project.id }],
      record: workspaceToolStatusRecord({ executor: { provider: "typescript", integration: "cli", rule: "tsc", project: project.id }, owner: job.owner,
        status: "failed", kind: "projects", projects: [project.id], paths: job.paths,
        description: "TypeScript project did not produce a complete result.", error: { kind: "execution", message } }) };
  } finally { buildInfo?.close(); }
}
