import { createRequire } from "node:module";
import path from "node:path";

import { escape, minimatch } from "minimatch";

import type { Rules, WorkspaceConfig, WorkspaceError, WorkspaceInventory, WorkspaceNode, WorkspaceRecord } from "#src/features/analysis/application/ports/out/workspace-operations-port.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.js";
import type { FileResult } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import { eslintProviderIdentity, isInstalledEslintRule, isMonoAtlasEslintRule } from "#src/features/analysis/infrastructure/eslint/provider-rule-inspection.js";
import { eslintSuppressionErrors } from "#src/features/analysis/infrastructure/eslint/result-integrity.js";
import type { RepositoryModel } from "#src/features/architecture/index.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import {
  absoluteWorkspaceNodeRoot, invokeWorkspaceTool, normalizeWorkspaceOwner, relativeWorkspacePath,
  workspaceOwnerForPath, workspaceToolStatusRecord, walkWorkspaceSourceFiles,
} from "#src/features/repository/observations.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { typeScriptPathTargets, typeScriptPathsForFile } from "#src/features/repository/typescript.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";

type Tooling = WorkspaceConfig["tooling"] & { alias?: string; paths?: { source?: string; tsconfig?: string } };
type Node = WorkspaceNode & { workspaceId?: string; profile?: { id: string } | null; sourceRoot?: string | null };
type Application = RepositoryModel["applications"][number];
interface LintInventory {
  nodes: Node[];
  applications?: readonly Application[];
  files?: (WorkspaceInventory["files"][number] & { host?: string; hosts?: string[] })[];
}
type SourcePaths = ReturnType<typeof ownerSourcePaths>;
type Alias = { alias: string | null; inactive?: boolean; reason: string; files?: unknown };
interface Scope {
  owner: Owner;
  node: Node;
  files: string[];
  environment: string;
  sourceRoot: string | null;
  ownerRuleControls: Rules;
  importPolicy: Alias & { enabled: boolean; sourceFiles: string | null; settings: object | null };
}
interface Options {
  root: string;
  projectFiles: Set<string>;
  ignored: string[];
  timeoutMs?: number;
  ruleControls: Rules;
  fix: boolean;
  eslintOnly: boolean;
}
type Diagnostic = ReturnType<typeof createDiagnostic>;
type ScopeResult = { diagnostics: Diagnostic[]; errors: WorkspaceError[]; execution?: WorkspaceRecord[]; record: WorkspaceRecord };
interface WorkerOutput {
  results: (FileResult & { ignored?: boolean })[];
  execution: WorkspaceRecord[];
  errors: string[];
}
const SOURCE_EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);
const TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);
const SKIP_DIRECTORIES = new Set([".git", ".monoatlas", "node_modules", "dist", "coverage", ".next", ".turbo"]);
const WORKER = createRequire(import.meta.url).resolve("#src/features/analysis/infrastructure/eslint/workspace-lint-worker.js");
const IMPORT_ALIAS_RULE_ID = "IMPORT-002";
const IMPORT_ALIAS_EXECUTOR = { provider: "monoatlas", integration: "custom-eslint-rule", rule: "internal-import-alias/no-relative-imports" };

function inside(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function repositoryPath(root: string, value: string) {
  return path.relative(root, value).split(path.sep).join("/") || ".";
}

function ownerSourcePaths(root: string, node: Node, application: Application | undefined, tooling: Tooling) {
  const directories: { source?: string; modules?: string } | undefined = application?.architecture && "directories" in application.architecture ? application.architecture.directories : undefined;
  const appRoot = path.resolve(root, application?.root ?? node.root ?? ".");
  const configuredSource = application?.paths?.source ?? directories?.source ?? node.sourceRoot ??
    (tooling.paths?.source && inside(appRoot, path.resolve(root, tooling.paths.source)) ? tooling.paths.source : null);
  if (typeof configuredSource !== "string" || configuredSource.trim() === "") return null;
  const repositoryCandidate = path.resolve(root, configuredSource);
  const sourceRoot = inside(appRoot, repositoryCandidate) ? repositoryCandidate : path.resolve(appRoot, configuredSource);
  if (!inside(root, sourceRoot) || !inside(appRoot, sourceRoot)) return null;
  const moduleRoot = directories?.modules
    ? path.resolve(appRoot, directories.modules)
    : application?.paths?.units
      ? path.resolve(root, application.paths.units)
      : null;
  return { appRoot, sourceRoot, sourceRelative: repositoryPath(root, sourceRoot),
    moduleRoot: moduleRoot && inside(root, moduleRoot) ? repositoryPath(root, moduleRoot) : null };
}

function globCoversOwnerSource(sourceRelative: string, patterns: unknown[]) {
  const probe = sourceRelative === "." ? "__monoatlas_alias_probe__.ts" : `${sourceRelative}/__monoatlas_alias_probe__.ts`;
  return patterns.some((pattern) => typeof pattern === "string" && minimatch(probe, pattern, { dot: true }));
}

function settingsSourceMatches(root: string, sourceRoot: string, tooling: Tooling) {
  const configured = tooling.paths?.source;
  return typeof configured === "string" && path.resolve(root, configured) === sourceRoot;
}

function inferOwnerAlias({ root, sourceRoot, files, tooling }: { root: string; sourceRoot: string; files: string[]; tooling: Tooling }): Alias {
  const context = createResolverContext();
  const projects = [...new Set([
    ...(Array.isArray(tooling.typescript?.projects) ? tooling.typescript.projects : []),
    tooling.typescript?.lintProject,
    tooling.paths?.tsconfig,
  ].filter((entry): entry is string => typeof entry === "string" && entry.trim() !== ""))];
  const pathConfigs = new Map<string, ReturnType<typeof typeScriptPathsForFile>[number]>();
  try {
    for (const file of files) {
      if (!TS_EXTENSIONS.has(path.extname(file).toLowerCase())) continue;
      for (const project of typeScriptPathsForFile(file, root, context, projects)) {
        pathConfigs.set(project.configPath, project);
      }
    }
  } catch (error) {
    return { alias: null, reason: `Owner TypeScript path settings could not be resolved: ${error instanceof Error ? error.message : String(error)}` };
  }
  const aliasesByProject = [...pathConfigs.values()].map(({ options, configPath }) => {
    const aliases = new Set<string>();
    for (const pattern of Object.keys(options.paths ?? {})) {
      if (!pattern.endsWith("/*") || pattern.indexOf("*") !== pattern.length - 1) continue;
      const alias = pattern.slice(0, -2);
      if (!alias || alias === "*" || /^(?:\.{1,2}|\/)/.test(alias)) continue;
      const targets = typeScriptPathTargets(`${alias}/__monoatlas_alias_probe__`, options, configPath);
      if (targets.length && targets.every((target) => path.resolve(target) === path.join(sourceRoot, "__monoatlas_alias_probe__"))) {
        aliases.add(alias);
      }
    }
    return aliases;
  });
  if (!aliasesByProject.length || aliasesByProject.every((aliases) => !aliases.size)) {
    return { alias: null, inactive: true, reason: "No TypeScript path alias targets this owner’s source root." };
  }
  if (aliasesByProject.some((aliases) => aliases.size !== 1)) {
    return { alias: null, reason: "The owner TypeScript path configuration does not identify one canonical source alias." };
  }
  const aliases = new Set(aliasesByProject.map((entries) => [...entries][0]));
  if (aliases.size !== 1) return { alias: null, reason: "Owner TypeScript projects use different canonical source aliases." };
  return { alias: [...aliases][0], reason: "Inferred from the owner's TypeScript path configuration." };
}

function ownerImportAliasPolicy({ root, sourcePaths, files, application, tooling, ruleControls }: { root: string; sourcePaths: SourcePaths; files: string[]; application?: Application; tooling: Tooling; ruleControls: Rules }): Alias {
  if (!sourcePaths) return { alias: null, inactive: true, reason: "The owner has no declared source root." };
  const ownerControl = application?.rules && Object.hasOwn(application.rules, IMPORT_ALIAS_RULE_ID)
    ? getRuleControl(application.rules, IMPORT_ALIAS_RULE_ID)
    : null;
  const ownerOptions = ownerControl?.options ?? {};
  const control = getRuleControl(ruleControls, IMPORT_ALIAS_RULE_ID);
  const configuredFiles = ownerControl ? ownerOptions.files : control.options.files;
  const filesMatch = Array.isArray(configuredFiles) && (globCoversOwnerSource(sourcePaths.sourceRelative, configuredFiles) ||
    files.some((file) => inside(sourcePaths.sourceRoot, file) && configuredFiles.some((pattern: string) =>
      minimatch(relativeWorkspacePath(root, file), pattern, { dot: true }))));
  if (ownerControl && Array.isArray(ownerOptions.files) && !filesMatch) {
    return { alias: null, inactive: true, reason: "The owner-level IMPORT-002 file scope excludes this source root." };
  }
  if (ownerControl && typeof ownerOptions.canonicalAlias === "string" && ownerOptions.canonicalAlias.trim()) {
    return { alias: ownerOptions.canonicalAlias.trim().replace(/\/+$/, ""), files: ownerOptions.files,
      reason: "Configured by the owner-level IMPORT-002 override." };
  }
  if (filesMatch && typeof control.options.canonicalAlias === "string" && control.options.canonicalAlias.trim()) {
    return { alias: control.options.canonicalAlias.trim().replace(/\/+$/, ""), files: control.options.files,
      reason: "Configured by IMPORT-002 for this owner's file scope." };
  }
  if ((!Array.isArray(configuredFiles) || filesMatch) && settingsSourceMatches(root, sourcePaths.sourceRoot, tooling)) {
    const alias = ownerOptions.canonicalAlias ?? control.options.canonicalAlias ?? tooling.alias;
    if (typeof alias === "string" && alias.trim()) {
      return { alias: alias.trim().replace(/\/+$/, ""), files: filesMatch ? configuredFiles : undefined,
        reason: "Configured with the owner's source root." };
    }
  }
  const inferred = inferOwnerAlias({ root, sourceRoot: sourcePaths.sourceRoot, files, tooling });
  return inferred.alias
    ? { ...inferred, files: filesMatch ? configuredFiles : undefined }
    : { alias: null, inactive: inferred.inactive && !ownerControl, reason: `${inferred.reason} No owner-specific canonical alias was declared.` };
}

function sourceFilesPattern(sourceRelative: string) {
  return `${sourceRelative === "." ? "" : `${sourceRelative}/`}**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}`;
}

function importSettingsForOwner(_root: string, application: Application | undefined, sourcePaths: NonNullable<SourcePaths>) {
  return {
    paths: { source: sourcePaths.sourceRelative, features: sourcePaths.moduleRoot, packages: null },
    architecture: application?.architecture ?? null,
  };
}

function controlsForOwner(ruleControls: Rules, importPolicy: Alias, sourcePaths: SourcePaths) {
  const controls = { ...ruleControls };
  if (!importPolicy.alias || !sourcePaths) {
    delete controls[IMPORT_ALIAS_RULE_ID];
    return controls;
  }
  const previous = getRuleControl(controls, IMPORT_ALIAS_RULE_ID);
  controls[IMPORT_ALIAS_RULE_ID] = {
    ...previous,
    options: {
      ...previous.options,
      canonicalAlias: importPolicy.alias,
      files: importPolicy.files ?? [sourceFilesPattern(sourcePaths.sourceRelative)],
    },
  };
  return controls;
}

function executeEslintScope({ root, owner, node, files, projectFiles, ignored, environment, timeoutMs,
  ruleControls, ownerRuleControls, importPolicy, fix, eslintOnly }: Options & Scope): ScopeResult {
  const executor = { provider: "eslint", integration: "command", rule: "eslint" };
  try {
    const effectiveRuleControls = ownerRuleControls ?? ruleControls;
    const definitions = Object.values(lintMessageRegistry).flatMap((section) => Object.values(section)).filter((entry) => entry && typeof entry.code === "string");
    const builtinRuleControls = Object.fromEntries(Object.entries(effectiveRuleControls).filter(([id]) => definitions.some((definition) => definition.code === id)));
    const asPattern = (file: string) => escape(relativeWorkspacePath(root, file));
    const typedPatterns = files.filter((file) => projectFiles.has(file)).map(asPattern);
    const input = JSON.stringify({ files, patterns: files.map(asPattern), typedPatterns, ignored, environment, fix, eslintOnly,
      timeoutMs, ruleControls: builtinRuleControls, importAlias: importPolicy?.alias ?? null,
      importSourceFiles: importPolicy?.sourceFiles ?? null, importSettings: importPolicy?.settings ?? null });
    const result = invokeWorkspaceTool(process.execPath, [WORKER], { root, timeoutMs, input });
    if (result.timedOut) {
      const message = (result.stderr || result.stdout || `ESLint timed out for owner ${node.id}.`).trim();
      return { diagnostics: [], errors: [{ stage: "eslint", message, owner }], record: workspaceToolStatusRecord({ executor, owner, status: "timed-out", kind: "paths",
        paths: files.map((file) => relativeWorkspacePath(root, file)), description: "ESLint timed out; owner coverage is incomplete.",
        error: { kind: "timeout", message, stdout: result.stdout ?? "", stderr: result.stderr ?? "" } }) };
    }
    if (result.signal || result.status !== 0) throw new Error((result.stderr || result.stdout || `ESLint terminated (${result.signal ?? result.status}).`).trim());
    const { results: payload, execution, errors } = JSON.parse(result.stdout) as WorkerOutput;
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
      const executorRule = message.ruleId?.replace(/--monoatlas-(?:error|warning)$/, "");
      const candidates = definitions.filter((definition) => definition.executors?.some((executor) => executor.rule === executorRule && (!executor.messageIds || executor.messageIds.includes(message.messageId ?? ""))));
      const hasRegisteredExecutor = definitions.some((definition) => definition.executors?.some((executor) => executor.rule === executorRule));
      const missingProviderRule = candidates.length === 0 && !isInstalledEslintRule(message.ruleId);
      if (candidates.length !== 1 && (candidates.length > 1 || hasRegisteredExecutor || isMonoAtlasEslintRule(message.ruleId) || missingProviderRule)) {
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
          location: { file: filePath, ...Object.fromEntries((["line", "column", "endLine", "endColumn"] as const)
            .filter((key) => Number.isInteger(message[key]) && (message[key] ?? 0) > 0)
            .map((key) => [key, message[key]])) },
          evidence: { fatal: false, ...(message.messageId ? { messageId: message.messageId } : {}),
            ...(message.engine ? { engine: message.engine } : {}) },
          fix: { available: false, automatic: false },
        }));
        continue;
      }
      const definition = candidates[0];
      if (!isRuleEnabled(effectiveRuleControls, definition.code, filePath, { root })) continue;
      diagnostics.push(createDiagnostic({ ruleId: definition.code, capability: definition.capability ?? `eslint.${executorRule}`,
        provider: { id: definition.provider ?? "eslint", rule: message.ruleId ?? undefined }, severity: getRuleControl(effectiveRuleControls, definition.code).severity ?? (message.severity === 2 ? "error" : "warning"), certainty: (definition.certainty ?? "deterministic") as Diagnostic["certainty"],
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

function executeEslintScopes({ root, scopes, projectFiles, ignored, timeoutMs, ruleControls, fix, eslintOnly }: Options & { scopes: Scope[] }) {
  const options = { root, projectFiles, ignored, timeoutMs, ruleControls, fix, eslintOnly };
  const resultByScope = new Map<Scope, ScopeResult>();
  const controlGroups = new Map<string, { controls: Rules; scopes: Scope[] }>();
  for (const scope of scopes) {
    const controls = scope.ownerRuleControls ?? ruleControls;
    const key = JSON.stringify([controls, scope.importPolicy?.alias, scope.sourceRoot]);
    if (!controlGroups.has(key)) controlGroups.set(key, { controls, scopes: [] });
    controlGroups.get(key)!.scopes.push(scope);
  }
  for (const { controls, scopes: group } of controlGroups.values()) {
    const executeOne = (scope: Scope) => executeEslintScope({ ...options, ...scope, ruleControls: controls });
    if (fix || group.length < 2) {
      for (const scope of group) resultByScope.set(scope, executeOne(scope));
      continue;
    }

    const environment = group[0].environment;
    const files = group.flatMap((scope) => scope.files);
    const batch = executeEslintScope({ ...options, ...group[0], ruleControls: controls, files });
    // A batch-level integrity or execution failure is retried per scope so each
    // owner keeps independent coverage and error attribution.
    if (batch.errors.length) {
      for (const scope of group) resultByScope.set(scope, executeOne(scope));
      continue;
    }

    const scopeByFile = new Map<string, Scope>();
    for (const scope of group) for (const file of scope.files) scopeByFile.set(relativeWorkspacePath(root, file), scope);
    const diagnosticsByScope = new Map<Scope, Diagnostic[]>(group.map((scope) => [scope, []]));
    for (const diagnostic of batch.diagnostics) {
      const scope = scopeByFile.get(diagnostic.location?.file ?? "");
      if (scope) diagnosticsByScope.get(scope)!.push(diagnostic);
    }
    for (const scope of group) resultByScope.set(scope, {
      diagnostics: diagnosticsByScope.get(scope)!,
      errors: [],
      execution: (batch.execution ?? []).flatMap((record) => {
        const paths = record.scope.paths.filter((file) => scopeByFile.get(file) === scope);
        return paths.length ? [{ ...record, owner: scope.owner, scope: { ...record.scope, paths } }] : [];
      }),
      record: workspaceToolStatusRecord({ executor: { provider: "eslint", integration: "command", rule: "eslint" }, owner: scope.owner, status: "completed", kind: "paths",
        paths: scope.files.map((file) => relativeWorkspacePath(root, file)), description: `Lint completed for the explicit ${environment} owner file list.` }),
    });
  }
  return scopes.map((scope) => resultByScope.get(scope)!);
}

export function runWorkspaceEslint({ root, inventory, tooling, projects = [], timeoutMs, fix = false, eslintOnly = false }: { root: string; inventory: LintInventory; tooling: Tooling; projects?: { files: string[] }[]; timeoutMs?: number; fix?: boolean; eslintOnly?: boolean }): { diagnostics: Diagnostic[]; errors: WorkspaceError[]; records: WorkspaceRecord[] } {
  const projectFiles = new Set(projects.flatMap((node) => node.files).map((file) => path.resolve(root, file)));
  const manifestPatterns = Array.isArray(tooling.typescript?.manifest) ? tooling.typescript.manifest : [];
  const owners = inventory.nodes.filter((node) => node.managed !== false && node.owner?.kind !== "package" && node.profile?.id !== "react-client" &&
    (node.profile || !inventory.applications?.some?.((app) => app.workspaceId === node.workspaceId && app.profile?.id === "react-client")))
    .sort((a, b) => absoluteWorkspaceNodeRoot(root, a).localeCompare(absoluteWorkspaceNodeRoot(root, b)));
  const records = [];
  const diagnostics = [];
  const errors = [];
  const unownedTs: { file: string; node: Node }[] = [];
  const fileRowsByPath = new Map((inventory.files ?? []).map((entry) => [path.resolve(root, entry.path), entry]));
  const scopesByEnvironment = new Map<string, Scope[]>();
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
    const sourcePaths = ownerSourcePaths(root, node, app, tooling);
    const ownerRuleControls = { ...(tooling.rules ?? {}), ...(app?.rules ?? {}) };
    const importAlias = ownerImportAliasPolicy({ root, sourcePaths, files: candidates, application: app,
      tooling, ruleControls: ownerRuleControls });
    const effectiveRuleControls = controlsForOwner(ownerRuleControls, importAlias, sourcePaths);
    const importPolicy = {
      alias: importAlias.alias,
      inactive: importAlias.inactive,
      enabled: getRuleControl(ownerRuleControls, IMPORT_ALIAS_RULE_ID).enabled,
      sourceFiles: sourcePaths ? sourceFilesPattern(sourcePaths.sourceRelative) : null,
      settings: sourcePaths ? importSettingsForOwner(root, app, sourcePaths) : null,
      reason: importAlias.reason,
    };
    const groups = new Map<string, Pick<Scope, "owner" | "environment" | "files">>();
    for (const file of candidates) {
      const fileRow = fileRowsByPath.get(file);
      const browserOnly = fileRow?.host === "browser" || Array.isArray(fileRow?.hosts) && fileRow.hosts.includes("browser") && !fileRow.hosts.includes("node");
      const environment = browserOnly || !fileRow?.host && !fileRow?.hosts && node.profile?.id === "react-client" || !fileRow?.host && !fileRow?.hosts && !node.profile && app?.profile?.id === "react-client" ? "client" : "node";
      const effectiveOwner = fileRow?.owner && typeof fileRow.owner === "object" ? fileRow.owner : owner;
      const groupKey = `${environment}:${JSON.stringify(effectiveOwner)}`;
      if (!groups.has(groupKey)) groups.set(groupKey, { environment, owner: effectiveOwner, files: [] });
      groups.get(groupKey)!.files.push(file);
    }
    for (const { environment, owner: effectiveOwner, files: scopedFiles } of groups.values()) {
      const ownerScopedFiles = sourcePaths
        ? scopedFiles.filter((file) => inside(sourcePaths.sourceRoot, file))
        : [];
      const scope = { owner: effectiveOwner, node, files: scopedFiles, environment,
        sourceRoot: sourcePaths?.sourceRoot ?? null,
        ownerRuleControls: effectiveRuleControls,
        importPolicy: { ...importPolicy, alias: ownerScopedFiles.length ? importPolicy.alias : null,
          sourceFiles: ownerScopedFiles.length ? importPolicy.sourceFiles : null,
          settings: ownerScopedFiles.length ? importPolicy.settings : null,
          reason: ownerScopedFiles.length ? importPolicy.reason : "This owner file group is outside the configured source root." } };
      if (!scopesByEnvironment.has(environment)) scopesByEnvironment.set(environment, []);
      scopesByEnvironment.get(environment)!.push(scope);
      orderedScopes.push(scope);
    }
  }
  const resultsByScope = new Map<Scope, ScopeResult>();
  const execute = (scopes: Scope[]) => executeEslintScopes({ root, scopes, projectFiles,
    ignored: tooling.ignores ?? [], timeoutMs, ruleControls: tooling.rules ?? {}, fix, eslintOnly });
  if (!fix) for (const scopes of scopesByEnvironment.values()) {
    for (const [index, result] of execute(scopes).entries()) resultsByScope.set(scopes[index], result);
  }
  for (const scope of orderedScopes) {
    if ("record" in scope) { records.push(scope.record); continue; }
    const result = fix ? execute([scope])[0] : resultsByScope.get(scope)!;
    diagnostics.push(...result.diagnostics);
    errors.push(...result.errors);
    records.push(result.record, ...(result.execution ?? []));
    const ruleControl = getRuleControl(scope.ownerRuleControls, IMPORT_ALIAS_RULE_ID);
    const candidates = scope.files.filter((file) => scope.sourceRoot && inside(scope.sourceRoot, file))
      .map((file) => relativeWorkspacePath(root, file))
      .filter((file) => !Array.isArray(ruleControl.options.files) || ruleControl.options.files.some((pattern: string) => minimatch(file, pattern, { dot: true })));
    const policyPaths = candidates.filter((file) => !isRuleExcepted(scope.ownerRuleControls, IMPORT_ALIAS_RULE_ID, file));
    const policyStatus = !scope.importPolicy.enabled ? "disabled"
      : !candidates.length || scope.importPolicy.inactive ? "not-applicable"
        : !policyPaths.length ? "excepted" : !scope.importPolicy.alias ? "unknown"
          : result.errors.length ? "failed" : "completed";
    const policyError = result.errors.map(({ message }) => message).filter(Boolean).join("\n");
    records.push({
      ...workspaceToolStatusRecord({ executor: IMPORT_ALIAS_EXECUTOR, owner: scope.owner, status: policyStatus,
        kind: "paths", paths: policyStatus === "completed" ? policyPaths : [], coverage: policyStatus === "completed" ? "observed" : "unknown",
        description: scope.importPolicy.alias
          ? `IMPORT-002 uses the owner’s source alias ${scope.importPolicy.alias}: ${scope.importPolicy.reason}`
          : `IMPORT-002 has no resolved owner alias: ${scope.importPolicy.reason}`,
        ...(policyStatus === "unknown" ? { error: { kind: "scope", message: scope.importPolicy.reason } }
          : policyStatus === "failed" ? { error: { kind: "execution", message: policyError || "Owner lint did not complete." } } : {}) }),
      ruleId: IMPORT_ALIAS_RULE_ID,
    });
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
