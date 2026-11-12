import path from "node:path";
import { pathToFileURL } from "node:url";
import { minimatch } from "minimatch";

import { createDiagnostic } from "#src/domain/diagnostics/diagnostic.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";
import { isIgnoredPath } from "#src/infrastructure/repository/ignored-path.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";
import { eslintSuppressionErrors } from "#src/infrastructure/eslint/result-integrity.js";
import { eslintProviderIdentity, isInstalledEslintRule, isRepoAtlasEslintRule } from "#src/infrastructure/eslint/provider-rule-inspection.js";
import {
  absoluteWorkspaceNodeRoot, invokeWorkspaceTool, normalizeWorkspaceOwner, relativeWorkspacePath,
  workspaceOwnerForPath, workspaceToolRequireFrom, workspaceToolStatusRecord, walkWorkspaceSourceFiles,
} from "#src/infrastructure/repository/workspace-tool-support.js";

const SOURCE_EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);
const TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);
const SKIP_DIRECTORIES = new Set([".git", ".repoatlas", "node_modules", "dist", "coverage", ".next", ".turbo"]);
const WORKER_SOURCE = String.raw`
const [eslintUrl, jsUrl, tseslintUrl, globalsUrl, controlsUrl, registryUrl, ruleControlsUrl, filesJson, patternsJson, projectFilesJson, ignoreJson, environmentJson, fixJson, ruleControlsJson] = process.argv.slice(1);
const [eslintModule, jsModule, tseslintModule, globalsModule] = await Promise.all([
  import(eslintUrl), import(jsUrl), import(tseslintUrl), import(globalsUrl),
]);
const ESLint = eslintModule.ESLint ?? eslintModule.default?.ESLint;
const js = jsModule.default ?? jsModule;
const tseslint = tseslintModule.default ?? tseslintModule;
const globals = globalsModule.default ?? globalsModule;
const [{ applyRuleControls }, { lintMessageRegistry }, { normalizeRuleControls }] = await Promise.all([
  import(controlsUrl), import(registryUrl), import(ruleControlsUrl),
]);
const files = JSON.parse(filesJson);
const patterns = JSON.parse(patternsJson);
const projectFiles = new Set(JSON.parse(projectFilesJson));
const ignored = JSON.parse(ignoreJson);
const environment = JSON.parse(environmentJson);
const tsFiles = files.map((file, index) => projectFiles.has(file) ? patterns[index] : null).filter(Boolean);
const tsCompatibilityRules = Object.fromEntries(Object.entries(tseslint.configs.eslintRecommended.rules).filter(([, value]) => value === "off"));
const overrideConfig = [
  js.configs.recommended,
  ...(tsFiles.length ? [{
    files: tsFiles,
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaVersion: "latest", sourceType: "module" } },
    rules: { ...tsCompatibilityRules, "no-unused-vars": "off", "no-debugger": "error", "no-constant-condition": "error" },
  }] : []),
  ...(patterns.length ? [{ files: patterns, languageOptions: { globals: environment === "client" ? globals.browser : globals.node } }] : []),
  ...(ignored.length ? [{ ignores: ignored }] : []),
];
const fix = JSON.parse(fixJson);
const controlledConfig = applyRuleControls(overrideConfig, normalizeRuleControls(JSON.parse(ruleControlsJson)), lintMessageRegistry, process.cwd());
const eslint = new ESLint({ cwd: process.cwd(), overrideConfigFile: true, overrideConfig: controlledConfig, fix, errorOnUnmatchedPattern: false, allowInlineConfig: false });
const results = await eslint.lintFiles(files);
if (fix) await ESLint.outputFixes(results);
process.stdout.write(JSON.stringify(results.map((result) => ({
  filePath: result.filePath,
  ignored: result.messages.some(({ ruleId, message }) => ruleId === null && /file (?:was )?ignored/i.test(message)),
  messages: result.messages.map(({ ruleId, messageId, severity, message, line, column, endLine, endColumn, fatal }) => ({
    ruleId, messageId, severity, message, line, column, endLine, endColumn, fatal,
  })),
  suppressedMessages: result.suppressedMessages,
}))));
`;

function executeEslintScope({ root, owner, node, files, projectFiles, modules, ignored, environment, timeoutMs, ruleControls, fix }) {
  const executor = { provider: "eslint", integration: "command", rule: "eslint" };
  try {
    const definitions = Object.values(lintMessageRegistry).flatMap((section) => Object.values(section)).filter((entry) => entry && typeof entry.code === "string");
    const builtinRuleControls = Object.fromEntries(Object.entries(ruleControls).filter(([id]) => definitions.some((definition) => definition.code === id)));
    const typed = files.filter((file) => projectFiles.has(file));
    const result = invokeWorkspaceTool(process.execPath, ["--input-type=module", "-e", WORKER_SOURCE, ...modules,
      JSON.stringify(files), JSON.stringify(files.map((file) => relativeWorkspacePath(root, file))), JSON.stringify(typed), JSON.stringify(ignored), JSON.stringify(environment), JSON.stringify(fix), JSON.stringify(builtinRuleControls)], { root, timeoutMs });
    if (result.timedOut) {
      const message = (result.stderr || result.stdout || `ESLint timed out for owner ${node.id}.`).trim();
      return { diagnostics: [], errors: [{ stage: "eslint", message, owner }], record: workspaceToolStatusRecord({ executor, owner, status: "timed-out", kind: "paths",
        paths: files.map((file) => relativeWorkspacePath(root, file)), description: "ESLint timed out; owner coverage is incomplete.",
        error: { kind: "timeout", message, stdout: result.stdout ?? "", stderr: result.stderr ?? "" } }) };
    }
    if (result.signal || result.status !== 0) throw new Error((result.stderr || result.stdout || `ESLint terminated (${result.signal ?? result.status}).`).trim());
    const payload = JSON.parse(result.stdout ?? "[]");
    const suppressions = eslintSuppressionErrors(payload, root);
    if (suppressions.length) throw new Error(suppressions.join("\n"));
    const ignoredFiles = payload.filter((file) => file.ignored).map((file) => path.resolve(file.filePath));
    const observedFiles = payload.filter((file) => !file.ignored).map((file) => path.resolve(file.filePath));
    if (observedFiles.some((file) => !files.includes(file))) throw new Error("ESLint returned a file outside the owner invocation scope.");
    const missingFiles = files.filter((file) => !observedFiles.includes(file));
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
          provider: { ...eslintProviderIdentity(message.ruleId), rule: message.ruleId ?? "parsing" },
          severity: message.severity === 2 ? "error" : "warning",
          certainty: "deterministic",
          message: message.message,
          location: { file: filePath, ...Object.fromEntries(["line", "column", "endLine", "endColumn"]
            .filter((key) => Number.isInteger(message[key]) && message[key] > 0)
            .map((key) => [key, message[key]])) },
          evidence: { fatal: false, ...(message.messageId ? { messageId: message.messageId } : {}) },
          fix: { available: false, automatic: false },
        }));
        continue;
      }
      const definition = candidates[0];
      if (!isRuleEnabled(ruleControls, definition.code, filePath, { root })) continue;
      diagnostics.push(createDiagnostic({ ruleId: definition.code, capability: definition.capability ?? `eslint.${executorRule}`,
        provider: { id: definition.provider ?? "eslint", rule: message.ruleId }, severity: getRuleControl(ruleControls, definition.code).severity ?? (message.severity === 2 ? "error" : "warning"), certainty: definition.certainty ?? "deterministic",
        message: message.message, location: { file: filePath, ...(message.line ? { line: message.line } : {}), ...(message.column ? { column: message.column } : {}) },
        evidence: { messageId: message.messageId ?? null }, fix: { available: false, automatic: false } }));
    }
    if (unsupported.length) {
      const message = `ESLint returned unregistered diagnostics:\n${unsupported.join("\n")}`;
      return { diagnostics, errors: [{ stage: "eslint", message, owner }], record: workspaceToolStatusRecord({ executor, owner, status: "failed", kind: "paths",
        paths: observedFiles.map((file) => relativeWorkspacePath(root, file)), description: "ESLint returned findings without an unambiguous registry mapping; owner coverage is incomplete.", error: { kind: "execution", message } }) };
    }
    return { diagnostics, errors: [], record: workspaceToolStatusRecord({ executor, owner, status: "completed", kind: "paths",
      paths: observedFiles.map((file) => relativeWorkspacePath(root, file)), description: `Explicit ${environment} owner file list returned results from ESLint.` }) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { diagnostics: [], errors: [{ stage: "eslint", message, owner }], record: workspaceToolStatusRecord({ executor, owner, status: "failed", kind: "paths",
      paths: files.map((file) => relativeWorkspacePath(root, file)), description: "ESLint did not produce complete file results.", error: { kind: "execution", message } }) };
  }
}

export function runWorkspaceEslint({ root, inventory, tooling, projects = [], timeoutMs, fix = false }) {
  const projectFiles = new Set(projects.flatMap((node) => node.files).map((file) => path.resolve(root, file)));
  const manifestPatterns = Array.isArray(tooling.typescript?.manifest) ? tooling.typescript.manifest : [];
  const owners = inventory.nodes.filter((node) => node.managed !== false && node.owner?.kind !== "package" && node.profile?.id !== "react-client" &&
    (node.profile || !inventory.applications?.some?.((app) => app.workspaceId === node.workspaceId && app.profile?.id === "react-client")))
    .sort((a, b) => absoluteWorkspaceNodeRoot(root, a).localeCompare(absoluteWorkspaceNodeRoot(root, b)));
  const records = [];
  const diagnostics = [];
  const errors = [];
  const unownedTs = [];
  const require = workspaceToolRequireFrom(import.meta.url);
  const modules = ["eslint", "@eslint/js", "typescript-eslint", "globals"].map((name) => pathToFileURL(require.resolve(name)).href);
  modules.push(...["./eslint-rule-controls.js", "../../domain/rules/registry/index.js", "../../domain/rules/rule-controls.js"]
    .map((module) => new URL(module, import.meta.url).href));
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
      records.push(workspaceToolStatusRecord({ executor: { provider: "eslint", integration: "command", rule: "eslint" }, owner, status: "completed", kind: "paths", description: "No eligible JavaScript or project-owned TypeScript files were found." }));
      continue;
    }
    const app = inventory.applications?.find?.((entry) => entry.workspaceId === node.workspaceId);
    const groups = new Map();
    for (const file of candidates) {
      const fileRow = inventory.files?.find?.((entry) => path.resolve(root, entry.path) === file);
      const browserOnly = fileRow?.host === "browser" || Array.isArray(fileRow?.hosts) && fileRow.hosts.includes("browser") && !fileRow.hosts.includes("node");
      const environment = browserOnly || !fileRow?.host && !fileRow?.hosts && node.profile?.id === "react-client" || !fileRow?.host && !fileRow?.hosts && !node.profile && app?.profile?.id === "react-client" ? "client" : "node";
      const effectiveOwner = fileRow?.owner && typeof fileRow.owner === "object" ? fileRow.owner : owner;
      const groupKey = `${environment}:${JSON.stringify(effectiveOwner)}`;
      if (!groups.has(groupKey)) groups.set(groupKey, { environment, owner: effectiveOwner, files: [] });
      groups.get(groupKey).files.push(file);
    }
    for (const { environment, owner: effectiveOwner, files: scopedFiles } of groups.values()) {
      const result = executeEslintScope({ root, owner: effectiveOwner, node, files: scopedFiles, projectFiles, modules, ignored: tooling.ignores ?? [], environment, timeoutMs, ruleControls: tooling.rules ?? {}, fix });
      diagnostics.push(...result.diagnostics); errors.push(...result.errors); records.push(result.record);
    }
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
