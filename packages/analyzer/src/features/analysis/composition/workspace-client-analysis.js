import path from "node:path";

import { minimatch } from "minimatch";

import {
  isClientNativeCheckSelected,
  isRepositoryNativeCheckSelected,
  selectWorkspaceTools,
} from "#src/features/analysis/application/command-selection.js";
import { createExecutionRecord } from "#src/features/analysis/application/execution-evidence.js";
import { analysisStages } from "#src/features/analysis/application/stages.js";
import { compositionBindingEntries, evaluateCompositionEntries, portBindingRuleId } from "#src/features/analysis/composition/port-adapter-checks.js";
import { runWorkspaceTypeLocality } from "#src/features/analysis/composition/workspace-type-locality.js";
import { checkClientTesting } from "#src/features/analysis/infrastructure/adapters/out/checks/client-testing.js";
import { checkFileLines } from "#src/features/analysis/infrastructure/adapters/out/checks/file-lines.js";
import { checkLibraryDependencies } from "#src/features/analysis/infrastructure/adapters/out/checks/library-dependencies.js";
import { checkReactPlatform } from "#src/features/analysis/infrastructure/adapters/out/checks/react-platform.js";
import { checkReferenceStructure } from "#src/features/analysis/infrastructure/adapters/out/checks/reference-structure.js";
import { checkSourceDirectory } from "#src/features/analysis/infrastructure/adapters/out/checks/source-directory.js";
import { checkStyles } from "#src/features/analysis/infrastructure/adapters/out/checks/styles.js";
import { checkTestOnlyPublicExports } from "#src/features/analysis/infrastructure/adapters/out/checks/test-only-public-exports.js";
import { createWorkspaceClientLintSession } from "#src/features/analysis/infrastructure/adapters/out/eslint/workspace-client-lint.js";
import { featurePublicEntryPaths } from "#src/features/architecture/domain/feature-public-entrypoints.js";
import { evaluatePortAdapterOperationContracts, portAdapterOperationBoundaries } from "#src/features/architecture/domain/port-adapter-operation-contracts.js";
import { providerCompatibilityIssue } from "#src/features/architecture/domain/provider-compatibility.js";
import { isIgnoredPath } from "#src/features/configuration/domain/ignored-path.js";
import { deriveApplicationTestingRoots } from "#src/features/configuration/domain/testing-policy.js";
import { createDiagnostic } from "#src/features/diagnostics/domain/diagnostic.js";
import { collectPortAdapterFacts } from "#src/features/repository/infrastructure/adapters/out/port-adapter-facts.js";
import { createResolverContext } from "#src/features/repository/infrastructure/adapters/out/resolver-context.js";
import { ruleApplicationReferences } from "#src/features/repository/infrastructure/adapters/out/rule-application-context.js";
import { isRuleEnabled } from "#src/features/repository/infrastructure/adapters/out/rule-controls.js";
import { classifyTestFile } from "#src/features/repository/infrastructure/adapters/out/test-policy.js";
import { collectRuleDefinitions } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";

const DEFAULT_TIMEOUT_MS = 120_000;
const SOURCE_EXTENSIONS = new Set([".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".ts", ".tsx"]);
const TYPESCRIPT_EXTENSIONS = new Set([".cts", ".mts", ".ts", ".tsx"]);
const ruleDefinitions = new Map(collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => [definition.code, definition]));
const relative = (root, target) => path.relative(root, target).split(path.sep).join("/");
const inside = (parent, child) => parent === child || child.startsWith(`${parent}${path.sep}`);

function selectedApplications(applications, analysisScope) {
  if (!analysisScope || analysisScope.full) return applications;
  const selected = new Set(analysisScope.selectedWorkspaceIds ?? []);
  return applications.filter((app) => selected.has(app.workspaceId ?? app.owner?.workspaceId));
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function rebasePattern(pattern, ownerRoot) {
  if (pattern === ownerRoot) return ".";
  if (pattern.startsWith(`${ownerRoot}/`)) return pattern.slice(ownerRoot.length + 1);
  return pattern;
}

/** Build the private owner context consumed by client checkers and ESLint. */
export function projectWorkspaceClientConfig({ root, config, application }) {
  const model = config?.model ?? config;
  const tooling = asObject(config?.tooling ?? model?.tooling);
  const repositoryRoot = path.resolve(root);
  const ownerRoot = path.resolve(repositoryRoot, application.root);
  const ownerRootRelative = relative(repositoryRoot, ownerRoot) || ".";
  if (ownerRootRelative.startsWith("../")) throw new TypeError(`Application ${application.id} escapes the repository boundary.`);
  const paths = { source: application.paths?.source, features: application.paths?.units ?? null,
    packages: tooling.paths?.packages ?? null, tests: application.paths?.tests ?? null, tsconfig: tooling.paths?.tsconfig ?? null };
  const testing = deriveApplicationTestingRoots(paths, {
    ...asObject(tooling.testing),
    packages: null,
  }, application, config?.applications);
  return {
    root: repositoryRoot,
    repositoryRoot,
    architecture: application.architecture ?? null,
    paths,
    alias: tooling.alias,
    ignores: tooling.ignores ?? [],
    typescript: asObject(tooling.typescript),
    typeLocality: { ...asObject(tooling.typeLocality),
      ignoredPrefixes: (tooling.typeLocality?.ignoredPrefixes ?? []).map((pattern) => rebasePattern(pattern, ownerRootRelative)) },
    packagePolicy: { enabled: false, defaultLayout: "flat", typeLocality: false, packages: {} },
    testing,
    tools: asObject(tooling.tools),
    rules: { ...asObject(tooling.rules), ...asObject(application.rules) },
    ownerRoot,
    ownerRootRelative,
    owner: structuredClone(application.owner),
  };
}

function toClientScopedConfig(config, application) {
  const root = config.ownerRoot;
  const paths = Object.fromEntries(Object.entries(config.paths).map(([key, value]) => [
    key, typeof value === "string" && value.startsWith(`${config.ownerRootRelative}/`)
      ? value.slice(config.ownerRootRelative.length + 1) : value,
  ]));
  const rules = Object.fromEntries(Object.entries(config.rules).map(([ruleId, control]) => {
    if (typeof control === "boolean") return [ruleId, control];
    const exceptions = control.exceptions?.map((pattern) => rebasePattern(pattern, config.ownerRootRelative));
    const options = { ...control.options };
    if (ruleId === "STRUCTURE-001" && typeof options.directory === "string") {
      options.directory = rebasePattern(options.directory, config.ownerRootRelative);
    }
    return [ruleId, { ...control, ...(exceptions ? { exceptions } : {}), options }];
  }));
  return { ...config, root, applications: null, paths, rules,
    ignores: config.ignores.map((pattern) => rebasePattern(pattern, config.ownerRootRelative)),
    typescript: { ...config.typescript, manifest: config.typescript.manifest.map((pattern) => rebasePattern(pattern, config.ownerRootRelative)) },
    testing: {
      ...config.testing,
      packages: null,
      roots: config.testing.roots.map((entry) => ({ ...entry, path: rebasePattern(entry.path, config.ownerRootRelative) })),
      filePatterns: config.testing.filePatterns.map((pattern) => rebasePattern(pattern, config.ownerRootRelative)),
      externalPatterns: config.testing.externalPatterns.map((pattern) => rebasePattern(pattern, config.ownerRootRelative)),
      supportPatterns: config.testing.supportPatterns.map((pattern) => rebasePattern(pattern, config.ownerRootRelative)),
    },
    owner: structuredClone(application.owner),
  };
}

function ownerFiles({ root, ownerRoot, application, inventory }) {
  const files = [];
  for (const file of inventory.files ?? []) {
    if (file.owner?.applicationId !== application.id) continue;
    if (!new Set(["application", "business-unit"]).has(file.owner.kind)) continue;
    if (file.owner.workspaceId && file.owner.workspaceId !== application.workspaceId) continue;
    const absolute = path.resolve(root, file.path);
    if (!inside(ownerRoot, absolute) || !SOURCE_EXTENSIONS.has(path.extname(absolute).toLowerCase())) continue;
    files.push(absolute);
  }
  return [...new Set(files)].sort();
}

function ownedProjects({ root, ownerRoot, application, projects }) {
  return projects.filter((project) => {
    const projectRoot = path.resolve(root, project.path);
    return (project.owner?.applicationId === application.id || project.workspaceId === application.workspaceId) &&
      inside(ownerRoot, projectRoot);
  }).sort((left, right) => left.path.localeCompare(right.path));
}

function projectFileNames(project) {
  return project.fileNames ?? project.files ?? [];
}

function matchesManifest(repositoryRoot, file, patterns) {
  const relativeFile = relative(repositoryRoot, file);
  return patterns.some((pattern) => minimatch(relativeFile, pattern, { dot: true }));
}

function record({ executor, ruleId, application, status, paths = [], coverage = "unknown", description, error }) {
  return {
    ...createExecutionRecord({ executor, ruleId, status,
      scope: { kind: "paths", paths, coverage, description }, ...(error ? { error } : {}) }),
    owner: structuredClone(application.owner),
  };
}

function cleanExecutor({ control, ...executor }) {
  void control;
  return executor;
}

function typeLocalityDiagnostics(config, projects, evidence, repositoryRoot, eligibleFiles, requiredFiles, portReferences) {
  return runWorkspaceTypeLocality({ root: config.root, repositoryRoot, config, projects, eligibleFiles,
    requiredFiles,
    sourceRoots: [config.paths.source, config.paths.packages].filter(Boolean),
    featuresRoot: config.paths.features, packagesRoot: config.paths.packages, portReferences, evidence }).diagnostics;
}

function providerForStage(stageId, context, evidence) {
  const { root, repositoryRoot, config, resolverContext } = context;
  switch (stageId) {
    case "client-testing":
      return checkClientTesting(config, { onEvidence: (name, detail) => { evidence[name] = detail; } });
    case "react-platform":
      return checkReactPlatform({ root, repositoryRoot, paths: config.paths, ruleControls: config.rules });
    case "reference-structure":
      return checkReferenceStructure(config, { onEvidence: (detail) => { evidence.reference = detail; } });
    case "type-locality":
      return typeLocalityDiagnostics(config, context.projects, evidence, repositoryRoot, context.eligibleFiles, context.requiredFiles, context.portReferences);
    case "port-adapter-bindings":
      return portAdapterBindingDiagnostics(context, evidence);
    case "style-policy":
      return checkStyles(config, { onEvidence: ({ ruleId, paths, coverage }) => { evidence[ruleId] = { paths, coverage }; } });
    case "source-directory":
      return checkSourceDirectory({ root, defaultDirectory: config.paths.source, ruleControls: config.rules });
    case "file-lines":
      return checkFileLines({ root, ignores: config.ignores, ruleControls: config.rules });
    case "test-public-api":
      return checkTestOnlyPublicExports({ root, resolverContext, paths: config.paths, testing: config.testing,
        alias: config.alias, ignores: config.ignores, ruleControls: config.rules });
    case "library-dependencies":
      return checkLibraryDependencies(config);
    default:
      throw new TypeError(`Unsupported client provider stage ${stageId}.`);
  }
}

function portAdapterBindingDiagnostics({ repositoryRoot, config, files, portReferences, resolverContext, executors }, evidence) {
  const references = portReferences.filter((reference) => reference.nodes.some((node) => node.nodeId === "feature.adapters-dir"))
    .map((reference) => {
      const feature = reference.nodes.find(({ role }) => role === "feature");
      const publicEntry = reference.nodes.find(({ nodeId }) => nodeId === "feature.public-entry");
      if (!feature || !publicEntry || !reference.nodes.some(({ nodeId }) => nodeId === "feature.ports-in-dir")) return reference;
      const publicPaths = featurePublicEntryPaths(feature.path, getRuleControl(config.rules, "BOUNDARY-007").options.entrypoints);
      return { ...reference, nodes: [...reference.nodes.filter((node) => node !== publicEntry),
        ...publicPaths.map((file) => ({ ...publicEntry, path: file }))] };
    });
  const directional = references.filter((reference) => reference.nodes.some((node) => node.nodeId === "feature.ports-in-dir"));
  const { boundaries, entries } = compositionBindingEntries(references, getRuleControl(config.rules, portBindingRuleId).options?.entries ?? []);
  const pathsForRule = (ruleId) => {
    if (ruleId === portBindingRuleId) return entries.map(({ file }) => file);
    const targets = directional.flatMap((reference) => reference.nodes)
      .filter(({ nodeId }) => nodeId === portAdapterOperationBoundaries[ruleId]).map(({ path: target }) => target);
    return files.map((file) => relative(repositoryRoot, file)).filter((file) => targets.some((target) => inside(target, file)));
  };
  const activePaths = new Map();
  for (const { ruleId } of executors) {
    const paths = [...new Set(pathsForRule(ruleId))].sort();
    const active = paths.filter((file) =>
      isRuleEnabled(config.rules, ruleId, path.resolve(repositoryRoot, file), { root: config.ownerRoot }));
    evidence[ruleId] = { paths, coverage: "observed", status: !paths.length ? "not-applicable" : !active.length ? "excepted" : "completed" };
    if (active.length) activePaths.set(ruleId, new Set(active));
  }
  if (!activePaths.size) return [];

  const graph = { ...collectPortAdapterFacts({
    root: repositoryRoot, settings: { ...config, root: repositoryRoot, resolverContext }, references, files, contractFiles: files,
  }), boundaries };
  const operationResults = evaluatePortAdapterOperationContracts(graph.contracts);
  const bindingEntries = entries.filter(({ file }) => activePaths.get(portBindingRuleId)?.has(file));
  const bindingResults = bindingEntries.length ? references.map((reference) =>
    evaluateCompositionEntries(graph, reference.nodes.find((node) => node.role === "feature")?.owner, bindingEntries)) : [];
  for (const item of operationResults.unknown) {
    if (activePaths.get(item.ruleId)?.has(item.file)) evidence[item.ruleId].coverage = "unknown";
  }
  if (bindingResults.some(({ unknown }) => unknown.length)) evidence[portBindingRuleId].coverage = "unknown";
  return [...operationResults.findings, ...bindingResults.flatMap(({ findings }) => findings)]
    .filter(({ ruleId, path: file }) => activePaths.get(ruleId)?.has(file))
    .map((finding) => {
      const { ruleId, path: file, line, column, details } = finding;
      const definition = ruleDefinitions.get(ruleId);
      return createDiagnostic({
        ruleId,
        capability: definition.capability,
        provider: { id: "monoatlas", rule: executors.find((executor) => executor.ruleId === ruleId).rule, version: "1" },
        severity: finding.severity ?? getRuleControl(config.rules, ruleId).severity ?? definition.defaultSeverity,
        certainty: definition.certainty,
        location: { file: path.resolve(repositoryRoot, file), line, column },
        message: `${details} ${definition.fix}`,
        evidence: finding,
        fix: { available: false, automatic: false },
      });
    });
}

function stageScope(stageId, executor, evidence) {
  const ruleEvidence = executor.ruleId ? evidence[executor.ruleId] : null;
  if (ruleEvidence && Array.isArray(ruleEvidence.paths) && ["observed", "unknown"].includes(ruleEvidence.coverage)) {
    return { paths: ruleEvidence.paths, coverage: ruleEvidence.coverage, status: ruleEvidence.status };
  }
  if (stageId === "client-testing") {
    const category = executor.ruleId?.startsWith("TEST-") || executor.ruleId === "STRUCTURE-003" ? "layout" : "tooling";
    const observed = evidence[category];
    if (observed && Array.isArray(observed.paths)) return { paths: observed.paths, coverage: observed.coverage };
  }
  if (stageId === "reference-structure" && evidence.reference) {
    return { paths: evidence.reference.paths, coverage: evidence.reference.coverage };
  }
  return { paths: [], coverage: "unknown" };
}

function rebaseDiagnostic(diagnostic, ownerRoot, ownerRootRelative) {
  if (!diagnostic.location?.file) return diagnostic;
  const file = path.isAbsolute(diagnostic.location.file)
    ? relative(ownerRoot, diagnostic.location.file)
    : diagnostic.location.file.split(path.sep).join("/");
  const prefix = ownerRootRelative === "." ? "" : `${ownerRootRelative}/`;
  return { ...diagnostic, location: { ...diagnostic.location, file: `${prefix}${file}` } };
}

function unsupportedEslintArgs(eslintArgs) {
  const internal = new Set(["--checks-only", "--eslint-only", "--fix"]);
  return eslintArgs.filter((argument) => !internal.has(argument));
}

/** Execute client-owned native architecture checks and MonoAtlas ESLint rules. */
export async function runWorkspaceClientAnalysis({
  root,
  config,
  inventory,
  analysisScope,
  ownerWorkspaceIds,
  clientPart = "all",
  command = "check",
  eslintArgs = [],
  resolverContext = createResolverContext(),
  write = () => {},
  writeOutput = () => {},
  projects = [],
  timeoutMs = DEFAULT_TIMEOUT_MS,
  toolchain,
  extensionPath,
} = {}) {
  void writeOutput;
  if (typeof root !== "string" || !Array.isArray(inventory?.files)) {
    throw new TypeError("Client analysis requires a repository root and resolved inventory files.");
  }
  if (!new Set(["all", "native", "lint"]).has(clientPart)) {
    throw new TypeError(`Unsupported client analysis part ${clientPart}.`);
  }
  const repositoryRoot = path.resolve(root);
  const model = config?.model ?? config;
  const applications = selectedApplications(Array.isArray(model?.applications) ? model.applications : [], analysisScope);
  const batchOwners = ownerWorkspaceIds && new Set(ownerWorkspaceIds);
  const diagnostics = [];
  const errors = [];
  const execution = [];
  const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  let portReferences;

  const runsNative = clientPart !== "lint";
  const runsLint = clientPart !== "native";
  const lintSession = runsLint ? createWorkspaceClientLintSession({ root: repositoryRoot, config, timeoutMs: timeout }) : null;
  try {
  for (const application of applications.filter((entry) => entry.profile?.id === "react-client")) {
    if (batchOwners && !batchOwners.has(application.workspaceId ?? application.owner?.workspaceId)) continue;
    const ownerRoot = path.resolve(repositoryRoot, application.root);
    const owner = application.owner ?? { kind: "application", applicationId: application.id, workspaceId: application.workspaceId };
    let clientConfig;
    try {
    clientConfig = projectWorkspaceClientConfig({ root: repositoryRoot, config, application: { ...application, owner } });
    } catch (error) {
      if (!runsNative) continue;
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ stage: "client-analysis", message, owner });
      execution.push(record({ executor: { provider: "monoatlas", integration: "native", rule: "client-analysis" },
        application: { ...application, owner }, status: "failed", description: "Application settings could not be projected to the private owner analysis context.", error: message }));
      continue;
    }

    const scopedConfig = toClientScopedConfig(clientConfig, { ...application, owner });

    const ownerInventory = { files: (inventory.files ?? []).filter((file) =>
      file.owner?.applicationId === application.id && ["application", "business-unit"].includes(file.owner.kind)) };
    const clientFiles = ownerFiles({ root: repositoryRoot, ownerRoot, application, inventory: ownerInventory });
    const appProjects = ownedProjects({ root: repositoryRoot, ownerRoot, application, projects });
    scopedConfig.moduleResolutionProjects = appProjects.map((project) => ({ path: path.resolve(repositoryRoot, project.path),
      fileNames: projectFileNames(project).map((file) => path.resolve(repositoryRoot, file)) }));
    const clientFileSet = new Set(clientFiles.map((file) => path.resolve(repositoryRoot, file)));
    const sourceRoot = path.resolve(repositoryRoot, application.paths?.source ?? application.root);
    const typeSourceFiles = clientFiles.filter((file) => inside(sourceRoot, file) &&
      TYPESCRIPT_EXTENSIONS.has(path.extname(file).toLowerCase()));
    const eligibleTypeFiles = [...new Set(appProjects.flatMap(projectFileNames)
      .map((file) => path.resolve(repositoryRoot, file)).filter((file) => clientFileSet.has(file)))];
    const nativeSelected = runsNative && isClientNativeCheckSelected(command, eslintArgs);
    const typeLocalitySelected = runsNative && isRepositoryNativeCheckSelected(command, eslintArgs);
    const eslintSelected = runsLint && selectWorkspaceTools(command, eslintArgs).has("eslint");
    const stages = analysisStages.filter((stage) => ["client-testing", "react-platform", "reference-structure", "type-locality", "port-adapter-bindings", "style-policy",
      "source-directory", "file-lines", "test-public-api", "library-dependencies"].includes(stage.id));

    if (nativeSelected || typeLocalitySelected) {
      for (const stage of stages) {
        if (!nativeSelected && !["type-locality", "port-adapter-bindings"].includes(stage.id)) continue;
        if (["type-locality", "port-adapter-bindings"].includes(stage.id) && !typeLocalitySelected) continue;
        if (stage.id === "client-testing" && !Object.hasOwn(scopedConfig.testing, "client")) continue;
        if (["reference-structure", "style-policy", "library-dependencies"].includes(stage.id) && !scopedConfig.architecture) {
          for (const executor of stage.executors) execution.push(record({ executor, ruleId: executor.ruleId,
            application: { ...application, owner }, status: "not-applicable", description: "This client has no architecture profile to evaluate." }));
          continue;
        }
        write(`\n=== ${stage.id} (${application.id}) ===`);
        const active = stage.executors.map((executor) => ({ ...executor, control: executor.ruleId ? getRuleControl(scopedConfig.rules, executor.ruleId) : null }));
        for (const item of active.filter(({ control }) => control && !control.enabled)) {
          const executor = cleanExecutor(item);
          execution.push(record({ executor, ruleId: executor.ruleId, application: { ...application, owner }, status: "disabled",
            description: `Rule ${item.ruleId} is disabled for application ${application.id}.` }));
        }
        const executors = active.filter(({ control }) => !control || control.enabled).map(cleanExecutor);
        if (!executors.length) continue;
        if (stage.id === "type-locality") {
          if (!typeSourceFiles.length) {
            for (const executor of executors) execution.push(record({ executor, ruleId: executor.ruleId,
              application: { ...application, owner }, status: "not-applicable",
              description: "The application has no owned TypeScript source files." }));
            continue;
          }
          if (!appProjects.length || !eligibleTypeFiles.length) {
            const message = !appProjects.length
              ? `Application ${application.id} has TypeScript source files but no explicitly owned TypeScript project.`
              : `Application ${application.id} has TypeScript source files that are not included in an explicitly owned TypeScript project.`;
            errors.push({ stage: stage.id, message, owner });
            for (const executor of executors) execution.push(record({ executor, ruleId: executor.ruleId,
              application: { ...application, owner }, status: "failed",
              description: `Execution of ${stage.id} could not establish project coverage for application ${application.id}.`, error: message }));
            continue;
          }
        }
        const evidence = {};
        try {
          const ownerPortReferences = stage.id === "port-adapter-bindings" || stage.id === "type-locality"
            ? (portReferences ??= ruleApplicationReferences(config)).filter((reference) => reference.applicationId === application.id) : [];
          const found = providerForStage(stage.id, { root: ownerRoot, repositoryRoot, config: scopedConfig, resolverContext,
            projects: appProjects, eligibleFiles: eligibleTypeFiles, requiredFiles: typeSourceFiles,
            ...(stage.id === "port-adapter-bindings" ? {
              executors,
              files: clientFiles.filter((file) => !isIgnoredPath(relative(ownerRoot, file), scopedConfig.ignores) &&
                !classifyTestFile(file, scopedConfig, ownerRoot)),
            } : {}),
            portReferences: ownerPortReferences }, evidence);
          diagnostics.push(...found.map((diagnostic) => rebaseDiagnostic(diagnostic, ownerRoot, clientConfig.ownerRootRelative)));
          for (const executor of executors) {
            const scope = stageScope(stage.id, executor, evidence);
            execution.push(record({ executor, ruleId: executor.ruleId, application: { ...application, owner }, status: scope.status ?? "completed",
              paths: scope.paths.map((file) => stage.id === "port-adapter-bindings" || clientConfig.ownerRootRelative === "."
                ? file : `${clientConfig.ownerRootRelative}/${file}`), coverage: scope.coverage,
              description: `Executed ${stage.id} for application ${application.id}.` }));
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          errors.push({ stage: stage.id, message, owner });
          for (const executor of executors) execution.push(record({ executor, ruleId: executor.ruleId,
            application: { ...application, owner }, status: "failed", description: `Execution of ${stage.id} failed for application ${application.id}.`, error: message }));
        }
      }
    }

    if (eslintSelected) {
      const eslintExecutor = analysisStages.find((stage) => stage.id === "lint").executors
        .find(({ provider, integration, rule }) => provider === "eslint" && integration === "command" && rule === "eslint");
      const rejected = unsupportedEslintArgs(eslintArgs);
      const projectForFile = new Map();
      for (const project of appProjects) {
        for (const file of projectFileNames(project)) {
          const absolute = path.resolve(repositoryRoot, file);
          if (inside(ownerRoot, absolute) && !projectForFile.has(absolute)) projectForFile.set(absolute, project);
        }
      }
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
        if (!projectForFile.has(file)) {
          unverifiedTypescript.push({ file, reason: "outside every explicit application-owned TypeScript project" });
          continue;
        }
        eligibleFiles.push(file);
      }
      if (rejected.length) {
        const message = `Client ESLint does not support forwarded arguments: ${rejected.join(" ")}.`;
        errors.push({ stage: "eslint", message, owner });
        execution.push(record({ executor: eslintExecutor, application: { ...application, owner }, status: "failed",
          description: "ESLint arguments could not be applied by the project-specific API runner.", error: message }));
      } else if (clientConfig.tools.eslint.enabled === false) {
        execution.push(record({ executor: eslintExecutor, application: { ...application, owner }, status: "disabled",
          description: `ESLint is disabled for application ${application.id}.` }));
      } else if (providerCompatibilityIssue(toolchain, "eslint")) {
        const message = providerCompatibilityIssue(toolchain, "eslint");
        errors.push({ stage: "eslint", code: "unsupported-provider", message, owner });
        execution.push(record({ executor: eslintExecutor, application: { ...application, owner }, status: "failed",
          description: "ESLint could not run because the selected provider is unsupported.", error: message }));
      } else if (clientFiles.length === 0) {
        const message = `Inventory has no owned source files for application ${application.id}; ESLint scope is unknown.`;
        errors.push({ stage: "eslint", message, owner });
        execution.push(record({ executor: eslintExecutor, application: { ...application, owner }, status: "unknown",
          description: message }));
      } else {
        write(`\n=== eslint (${application.id}) ===`);
        const scopeMessages = [];
        for (const { file, reason } of unverifiedTypescript) {
          const relativeFile = relative(repositoryRoot, file);
          const message = `TypeScript file ${relativeFile} is ${reason}; it was not parsed by ESLint.`;
          scopeMessages.push(message);
          errors.push({ stage: "eslint", message, owner });
          execution.push(record({ executor: { provider: "typescript", integration: "project", rule: "typescript-project-membership" },
            application: { ...application, owner }, status: "unknown", paths: [relativeFile], description: message, error: message }));
        }
        const groups = new Map();
        const untypedFiles = eligibleFiles.filter((file) => !TYPESCRIPT_EXTENSIONS.has(path.extname(file).toLowerCase()));
        if (untypedFiles.length) groups.set(null, untypedFiles);
        for (const file of eligibleFiles.filter((entry) => TYPESCRIPT_EXTENSIONS.has(path.extname(entry).toLowerCase()))) {
          const project = projectForFile.get(file);
          if (!groups.has(project)) groups.set(project, []);
          groups.get(project).push(file);
        }
        const allErrors = [];
        const observedFiles = [];
        const expectedFiles = [...eligibleFiles];
        for (const [project, files] of groups) {
          const lint = await lintSession.lint({ applicationId: application.id,
            fix: eslintArgs.includes("--fix"),
            eslintOnly: eslintArgs.includes("--eslint-only"),
            extensionPath, typescriptProject: project ? relative(repositoryRoot, path.resolve(repositoryRoot, project.path)) : null,
            files, timeoutMs: timeout });
          diagnostics.push(...lint.diagnostics);
          allErrors.push(...lint.errors);
          const failedRules = lint.execution.filter(({ status }) => status === "failed");
          if (failedRules.length) allErrors.push(`${failedRules.length} ESLint rule execution(s) failed for application ${application.id}.`);
          observedFiles.push(...lint.paths);
          for (const entry of lint.execution) {
            execution.push({ ...entry, owner: structuredClone(owner), scope: { ...entry.scope, paths: entry.scope?.paths ?? [] } });
          }
        }
        const observedSet = new Set(observedFiles);
        const missingResults = expectedFiles.filter((file) => !observedSet.has(file));
        if (missingResults.length) allErrors.push(`ESLint returned no file results for: ${missingResults.map((file) => relative(repositoryRoot, file)).join(", ")}.`);
        if (allErrors.length) errors.push({ stage: "eslint", message: allErrors.join("\n"), owner });
        const unknownRules = execution.some((entry) => entry.owner?.applicationId === application.id &&
          entry.executor?.provider === "eslint" && (entry.status === "unknown" || entry.scope?.coverage === "unknown"));
        const status = allErrors.length ? "failed" : scopeMessages.length || unknownRules ? "unknown" : "completed";
        const files = [...new Set(observedFiles)].map((file) => relative(repositoryRoot, file));
        execution.push(record({ executor: eslintExecutor, application: { ...application, owner }, status,
          paths: files, coverage: status === "completed" ? "observed" : "unknown",
          description: `ESLint returned results for ${files.length} inventory-owned files for application ${application.id}.`,
          ...((allErrors.length || scopeMessages.length) ? { error: [...allErrors, ...scopeMessages].join("\n") } : {}) }));
      }
    }

    // The resolved TS project graph supplies exact typed-file membership without invoking tsc.
  }
  } finally { await lintSession?.close(); }
  return { diagnostics, errors, execution };
}
