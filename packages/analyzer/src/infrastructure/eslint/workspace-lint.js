import path from "node:path";
import { fileURLToPath } from "node:url";
import { escape, minimatch } from "minimatch";

import { createDiagnostic } from "#src/domain/diagnostics/diagnostic.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";
import { isIgnoredPath } from "#src/infrastructure/repository/ignored-path.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";
import { eslintSuppressionErrors } from "#src/infrastructure/eslint/result-integrity.js";
import { eslintProviderIdentity, isInstalledEslintRule, isRepoAtlasEslintRule } from "#src/infrastructure/eslint/provider-rule-inspection.js";
import {
  absoluteWorkspaceNodeRoot, invokeWorkspaceTool, normalizeWorkspaceOwner, relativeWorkspacePath,
  workspaceOwnerForPath, workspaceToolStatusRecord, walkWorkspaceSourceFiles,
} from "#src/infrastructure/repository/workspace-tool-support.js";

const SOURCE_EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);
const TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);
const SKIP_DIRECTORIES = new Set([".git", ".repoatlas", "node_modules", "dist", "coverage", ".next", ".turbo"]);
const WORKER = fileURLToPath(new URL("./workspace-lint-worker.js", import.meta.url));

function executeEslintScope({ root, owner, node, files, projectFiles, ignored, environment, timeoutMs, ruleControls, fix, eslintOnly }) {
  const executor = { provider: "eslint", integration: "command", rule: "eslint" };
  try {
    const definitions = Object.values(lintMessageRegistry).flatMap((section) => Object.values(section)).filter((entry) => entry && typeof entry.code === "string");
    const builtinRuleControls = Object.fromEntries(Object.entries(ruleControls).filter(([id]) => definitions.some((definition) => definition.code === id)));
    const asPattern = (file) => escape(relativeWorkspacePath(root, file));
    const typedPatterns = files.filter((file) => projectFiles.has(file)).map(asPattern);
    const input = JSON.stringify({ files, patterns: files.map(asPattern), typedPatterns, ignored, environment, fix, eslintOnly,
      timeoutMs, ruleControls: builtinRuleControls });
    const result = invokeWorkspaceTool(process.execPath, [WORKER], { root, timeoutMs, input });
    if (result.timedOut) {
      const message = (result.stderr || result.stdout || `ESLint timed out for owner ${node.id}.`).trim();
      return { diagnostics: [], errors: [{ stage: "eslint", message, owner }], record: workspaceToolStatusRecord({ executor, owner, status: "timed-out", kind: "paths",
        paths: files.map((file) => relativeWorkspacePath(root, file)), description: "ESLint timed out; owner coverage is incomplete.",
        error: { kind: "timeout", message, stdout: result.stdout ?? "", stderr: result.stderr ?? "" } }) };
    }
    if (result.signal || result.status !== 0) throw new Error((result.stderr || result.stdout || `ESLint terminated (${result.signal ?? result.status}).`).trim());
    const { results: payload, execution, errors } = JSON.parse(result.stdout);
    if (errors.length) {
      const message = errors.join("\n");
      return {
        diagnostics: [], errors: errors.map((error) => ({ stage: "eslint", message: error, owner })),
        execution: execution.map((record) => ({ ...record, owner })),
        record: workspaceToolStatusRecord({ executor, owner, status: "failed", kind: "paths",
          paths: files.map((file) => relativeWorkspacePath(root, file)), description: "Lint did not cover all requested files.",
          error: { kind: "execution", message } }),
      };
    }
    const suppressions = eslintSuppressionErrors(payload, root);
    if (suppressions.length) throw new Error(suppressions.join("\n"));
    const ignoredFiles = payload.filter((file) => file.ignored).map((file) => path.resolve(file.filePath));
    const observedFiles = payload.filter((file) => !file.ignored).map((file) => path.resolve(file.filePath));
    const observedFileSet = new Set(observedFiles);
    const fileSet = new Set(files);
    if (observedFiles.some((file) => !fileSet.has(file))) throw new Error("ESLint returned a file outside the owner invocation scope.");
    const missingFiles = files.filter((file) => !observedFileSet.has(file));
    if (missingFiles.length) {
      const ignoredPaths = ignoredFiles.map((file) => relativeWorkspacePath(root, file));
      const missingPaths = missingFiles.map((file) => relativeWorkspacePath(root, file));
      throw new Error(`ESLint did not return results for every eligible input. Missing: ${missingPaths.join(", ")}${ignoredPaths.length ? `; ignored: ${ignoredPaths.join(", ")}` : ""}.`);
    }
    const diagnostics = [];
    const unsupported = [];
    for (const file of payload.filter((entry) => !entry.ignored)) for (const message of file.messages) {
      if (message.fatal) throw new Error(`ESLint parser failure in ${relativeWorkspacePath(root, file.filePath)}: ${message.message}`);
      if (typeof message.message !== "string" || ![1, 2].includes(message.severity)) {
        throw new Error(`ESLint returned an invalid diagnostic for ${relativeWorkspacePath(root, file.filePath)}.`);
      }
      const executorRule = message.ruleId?.replace(/--repoatlas-(?:error|warning)$/, "");
      const candidates = definitions.filter((definition) => definition.executors?.some((executor) => executor.rule === executorRule && (!executor.messageIds || executor.messageIds.includes(message.messageId))));
      const hasRegisteredExecutor = definitions.some((definition) => definition.executors?.some((executor) => executor.rule === executorRule));
      const missingProviderRule = candidates.length === 0 && !isInstalledEslintRule(message.ruleId);
      if (candidates.length !== 1 && (candidates.length > 1 || hasRegisteredExecutor || isRepoAtlasEslintRule(message.ruleId) || missingProviderRule)) {
        const location = [relativeWorkspacePath(root, file.filePath), message.line, message.column]
          .filter((value) => value !== undefined && value !== null).join(":");
        unsupported.push(`${location}: ${message.ruleId ?? "unknown"}/${message.messageId ?? "no-message-id"}: ${message.message}`);
        continue;
      }
      const filePath = relativeWorkspacePath(root, file.filePath);
      if (candidates.length === 0) {
        diagnostics.push(createDiagnostic({
          ruleId: message.ruleId ?? "eslint/parsing-error",
          capability: `eslint.${message.ruleId ?? "parsing"}`,
          provider: message.oxlintRule ? { id: "oxlint", rule: message.oxlintRule }
            : { ...eslintProviderIdentity(message.ruleId), rule: message.ruleId ?? "parsing" },
          severity: message.severity === 2 ? "error" : "warning",
          certainty: "deterministic",
          message: message.message,
          location: { file: filePath, ...Object.fromEntries(["line", "column", "endLine", "endColumn"]
            .filter((key) => Number.isInteger(message[key]) && message[key] > 0)
            .map((key) => [key, message[key]])) },
          evidence: { fatal: false, ...(message.messageId ? { messageId: message.messageId } : {}),
            ...(message.engine ? { engine: message.engine } : {}) },
          fix: { available: false, automatic: false },
        }));
        continue;
      }
      const definition = candidates[0];
      if (!isRuleEnabled(ruleControls, definition.code, filePath, { root })) continue;
      diagnostics.push(createDiagnostic({ ruleId: definition.code, capability: definition.capability ?? `eslint.${executorRule}`,
        provider: { id: definition.provider ?? "eslint", rule: message.ruleId }, severity: getRuleControl(ruleControls, definition.code).severity ?? (message.severity === 2 ? "error" : "warning"), certainty: definition.certainty ?? "deterministic",
        message: message.message, location: { file: filePath, ...(message.line ? { line: message.line } : {}), ...(message.column ? { column: message.column } : {}) },
        evidence: { messageId: message.messageId ?? null, ...(message.engine ? { engine: message.engine } : {}) },
        fix: { available: false, automatic: false } }));
    }
    if (unsupported.length) {
      const message = `ESLint returned unregistered diagnostics:\n${unsupported.join("\n")}`;
      return { diagnostics, errors: [{ stage: "eslint", message, owner }], record: workspaceToolStatusRecord({ executor, owner, status: "failed", kind: "paths",
        paths: observedFiles.map((file) => relativeWorkspacePath(root, file)), description: "ESLint returned findings without an unambiguous registry mapping; owner coverage is incomplete.", error: { kind: "execution", message } }) };
    }
    return { diagnostics, errors: [], execution: execution.map((record) => ({ ...record, owner })),
      record: workspaceToolStatusRecord({ executor, owner, status: "completed", kind: "paths",
        paths: observedFiles.map((file) => relativeWorkspacePath(root, file)), description: `Lint completed for the explicit ${environment} owner file list.` }) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { diagnostics: [], errors: [{ stage: "eslint", message, owner }], record: workspaceToolStatusRecord({ executor, owner, status: "failed", kind: "paths",
      paths: files.map((file) => relativeWorkspacePath(root, file)), description: "ESLint did not produce complete file results.", error: { kind: "execution", message } }) };
  }
}

function executeEslintScopes({ root, scopes, projectFiles, ignored, timeoutMs, ruleControls, fix, eslintOnly }) {
  const options = { root, projectFiles, ignored, timeoutMs, ruleControls, fix, eslintOnly };
  if (fix || scopes.length < 2) {
    return scopes.map((scope) => executeEslintScope({ ...options, ...scope }));
  }

  const environment = scopes[0].environment;
  const files = scopes.flatMap((scope) => scope.files);
  const batch = executeEslintScope({ ...options, ...scopes[0], files });
  // A batch-level integrity or execution failure is retried per scope so each
  // owner keeps independent coverage and error attribution.
  if (batch.errors.length) {
    return scopes.map((scope) => executeEslintScope({ ...options, ...scope }));
  }

  const scopeByFile = new Map();
  for (const scope of scopes) for (const file of scope.files) scopeByFile.set(relativeWorkspacePath(root, file), scope);
  const diagnosticsByScope = new Map(scopes.map((scope) => [scope, []]));
  for (const diagnostic of batch.diagnostics) {
    const scope = scopeByFile.get(diagnostic.location.file);
    if (scope) diagnosticsByScope.get(scope).push(diagnostic);
  }
  return scopes.map((scope) => ({
    diagnostics: diagnosticsByScope.get(scope),
    errors: [],
    execution: batch.execution.flatMap((record) => {
      const paths = record.scope.paths.filter((file) => scopeByFile.get(file) === scope);
      return paths.length ? [{ ...record, owner: scope.owner, scope: { ...record.scope, paths } }] : [];
    }),
    record: workspaceToolStatusRecord({ executor: { provider: "eslint", integration: "command", rule: "eslint" }, owner: scope.owner, status: "completed", kind: "paths",
      paths: scope.files.map((file) => relativeWorkspacePath(root, file)), description: `Lint completed for the explicit ${environment} owner file list.` }),
  }));
}

export function runWorkspaceEslint({ root, inventory, tooling, projects = [], timeoutMs, fix = false, eslintOnly = false }) {
  const projectFiles = new Set(projects.flatMap((node) => node.files).map((file) => path.resolve(root, file)));
  const manifestPatterns = Array.isArray(tooling.typescript?.manifest) ? tooling.typescript.manifest : [];
  const owners = inventory.nodes.filter((node) => node.managed !== false && node.owner?.kind !== "package" && node.profile?.id !== "react-client" &&
    (node.profile || !inventory.applications?.some?.((app) => app.workspaceId === node.workspaceId && app.profile?.id === "react-client")))
    .sort((a, b) => absoluteWorkspaceNodeRoot(root, a).localeCompare(absoluteWorkspaceNodeRoot(root, b)));
  const records = [];
  const diagnostics = [];
  const errors = [];
  const unownedTs = [];
  const fileRowsByPath = new Map((inventory.files ?? []).map((entry) => [path.resolve(root, entry.path), entry]));
  const scopesByEnvironment = new Map();
  const orderedScopes = [];
  for (const node of owners) {
    const owner = normalizeWorkspaceOwner(node);
    const inventoryFiles = Array.isArray(inventory.files) ? inventory.files
      .filter((entry) => entry.workspaceId === node.workspaceId)
      .map((entry) => path.resolve(root, entry.path)) : null;
    const files = (inventoryFiles ?? walkWorkspaceSourceFiles(absoluteWorkspaceNodeRoot(root, node), SOURCE_EXTENSIONS, SKIP_DIRECTORIES))
      .filter((file) => SOURCE_EXTENSIONS.has(path.extname(file).toLowerCase()) && workspaceOwnerForPath(root, inventory, file)?.id === node.id && !isIgnoredPath(relativeWorkspacePath(root, file), tooling.ignores ?? []));
    const candidates = files.filter((file) => {
      if (!TS_EXTENSIONS.has(path.extname(file).toLowerCase())) return true;
      const inManifest = manifestPatterns.some((pattern) => minimatch(relativeWorkspacePath(root, file), pattern, { dot: true }));
      if (projectFiles.has(file) && inManifest) return true;
      unownedTs.push({ file, node });
      return false;
    });
    if (!candidates.length) {
      orderedScopes.push({ record: workspaceToolStatusRecord({ executor: { provider: "eslint", integration: "command", rule: "eslint" }, owner,
        status: "completed", kind: "paths", description: "No eligible JavaScript or project-owned TypeScript files were found." }) });
      continue;
    }
    const app = inventory.applications?.find?.((entry) => entry.workspaceId === node.workspaceId);
    const groups = new Map();
    for (const file of candidates) {
      const fileRow = fileRowsByPath.get(file);
      const browserOnly = fileRow?.host === "browser" || Array.isArray(fileRow?.hosts) && fileRow.hosts.includes("browser") && !fileRow.hosts.includes("node");
      const environment = browserOnly || !fileRow?.host && !fileRow?.hosts && node.profile?.id === "react-client" || !fileRow?.host && !fileRow?.hosts && !node.profile && app?.profile?.id === "react-client" ? "client" : "node";
      const effectiveOwner = fileRow?.owner && typeof fileRow.owner === "object" ? fileRow.owner : owner;
      const groupKey = `${environment}:${JSON.stringify(effectiveOwner)}`;
      if (!groups.has(groupKey)) groups.set(groupKey, { environment, owner: effectiveOwner, files: [] });
      groups.get(groupKey).files.push(file);
    }
    for (const { environment, owner: effectiveOwner, files: scopedFiles } of groups.values()) {
      const scope = { owner: effectiveOwner, node, files: scopedFiles, environment };
      if (!scopesByEnvironment.has(environment)) scopesByEnvironment.set(environment, []);
      scopesByEnvironment.get(environment).push(scope);
      orderedScopes.push(scope);
    }
  }
  const resultsByScope = new Map();
  const execute = (scopes) => executeEslintScopes({ root, scopes, projectFiles,
    ignored: tooling.ignores ?? [], timeoutMs, ruleControls: tooling.rules ?? {}, fix, eslintOnly });
  if (!fix) for (const scopes of scopesByEnvironment.values()) {
    for (const [index, result] of execute(scopes).entries()) resultsByScope.set(scopes[index], result);
  }
  for (const scope of orderedScopes) {
    if (scope.record) { records.push(scope.record); continue; }
    const result = fix ? execute([scope])[0] : resultsByScope.get(scope);
    diagnostics.push(...result.diagnostics);
    errors.push(...result.errors);
    records.push(result.record, ...(result.execution ?? []));
  }
  for (const { file, node } of unownedTs) {
    const owner = normalizeWorkspaceOwner(node);
    const inProject = projectFiles.has(file);
    const message = inProject
      ? `TypeScript file is in a project but outside typescript.manifest and was not parsed by ESLint: ${relativeWorkspacePath(root, file)}.`
      : `TypeScript file is outside all configured TypeScript projects and was not parsed by ESLint: ${relativeWorkspacePath(root, file)}.`;
    errors.push({ stage: "eslint", message, owner });
    records.push(workspaceToolStatusRecord({ executor: { provider: "eslint", integration: "command", rule: "eslint" }, owner, status: "unknown", kind: "paths",
      paths: [relativeWorkspacePath(root, file)], description: inProject ? "TypeScript outside the declared lint manifest is excluded; no JavaScript fallback parser is used." : "Out-of-project TypeScript is excluded; no JavaScript fallback parser is used.", error: { kind: "scope", message } }));
  }
  return { diagnostics, errors, records };
}
