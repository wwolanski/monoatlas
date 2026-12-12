import path from "node:path";

import { isRepositoryNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import { createExecutionRecord } from "#src/features/analysis/application/execution-evidence.js";
import { evaluateCompositionEntries } from "#src/features/analysis/composition/port-adapter-checks.js";
import { TYPE_LOCALITY_EXECUTOR, TYPE_LOCALITY_RULE_IDS, runWorkspaceTypeLocality } from "#src/features/analysis/composition/workspace-type-locality.js";
import { collectServerEffectFacts } from "#src/features/analysis/infrastructure/adapters/out/eslint/server-effect-facts.js";
import { evaluateFastifyArchitecture, fastifyRuleIds } from "#src/features/architecture/domain/fastify-contract.js";
import { compositionEntriesAt } from "#src/features/architecture/domain/port-adapter-bindings.js";
import { evaluatePortAdapterOperationContracts, portAdapterOperationBoundaries } from "#src/features/architecture/domain/port-adapter-operation-contracts.js";
import { serverPortBoundaryContexts } from "#src/features/architecture/domain/server-architecture.js";
import { evaluateServerArchitecture } from "#src/features/architecture/domain/server-boundary-contract.js";
import { evaluateServerRuntime, serverRuntimeRuleIds } from "#src/features/architecture/domain/server-runtime-contract.js";
import { evaluateServerStorage, serverStorageRuleIds } from "#src/features/architecture/domain/server-storage-contract.js";
import { resolveTestingSystem } from "#src/features/architecture/domain/testing-system.js";
import { isIgnoredPath } from "#src/features/configuration/domain/ignored-path.js";
import { createDiagnostic } from "#src/features/diagnostics/domain/diagnostic.js";
import { collectFastifyFacts } from "#src/features/repository/infrastructure/adapters/out/fastify-facts.js";
import { collectFastifyKnipEntries } from "#src/features/repository/infrastructure/adapters/out/fastify-knip-facts.js";
import { collectServerPortAdapterFacts, serverPortAdapterReferences } from "#src/features/repository/infrastructure/adapters/out/port-adapter-facts.js";
import { createResolverContext } from "#src/features/repository/infrastructure/adapters/out/resolver-context.js";
import { isRuleEnabled } from "#src/features/repository/infrastructure/adapters/out/rule-controls.js";
import { collectServerRuntimeFacts } from "#src/features/repository/infrastructure/adapters/out/server-runtime-facts.js";
import { selectServerSourceFiles } from "#src/features/repository/infrastructure/adapters/out/server-source-files.js";
import { collectServerStorageFacts } from "#src/features/repository/infrastructure/adapters/out/server-storage-facts.js";
import { createWorkspaceResolver } from "#src/features/repository/infrastructure/adapters/out/workspace-resolver.js";
import { composeServerRuleApplications } from "#src/features/rules/composition/server-rule-applications.js";
import { collectRuleDefinitions } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";

function selectedApplications(applications, analysisScope) {
  if (!analysisScope || analysisScope.full) return applications;
  const selected = new Set(analysisScope.selectedWorkspaceIds ?? []);
  return applications.filter((app) => selected.has(app.workspaceId ?? app.owner?.workspaceId));
}

const definitions = new Map(collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => [definition.code, definition]));
const inside = (parent, child) => child === parent || (parent === "."
  ? typeof child === "string" && child.length > 0 && !child.startsWith("/") && !child.split("/").some((part) => part === "." || part === "..")
  : typeof child === "string" && child.startsWith(`${parent}/`));
const joinWorkspacePath = (parent, child) => parent === "." ? child : `${parent}/${child}`;

function record({ ruleId, ruleApplicationId, owner, status, paths, description, error, executor = { provider: "monoatlas", integration: "native", rule: "server-architecture" } }) {
  return { ...createExecutionRecord({
    executor,
    ruleId, status,
    scope: { kind: "paths", paths, coverage: status === "completed" ? "observed" : "unknown", description },
    ...(error ? { error: { message: error } } : {}),
  }), owner, ...(ruleApplicationId ? { ruleApplicationId } : {}) };
}

function mergePortGraphs(graphs) {
  const all = graphs.filter(Boolean);
  const unknown = all.flatMap((graph) => graph.unknown ?? []);
  const status = all.some((graph) => graph.status === "error") ? "error"
    : all.some((graph) => graph.status === "unknown") ? "unknown"
      : all.some((graph) => graph.status === "observed") ? "observed" : "not-run";
  const unique = (key) => [...new Map(all.flatMap((graph) => graph[key] ?? []).map((item) => [
    key === "symbols" ? item.id : key === "relations" ? `${item.kind}:${item.source}:${item.target}:${item.location?.file}:${item.location?.line}`
      : key === "adapterPoints" ? item.symbolId : key === "bindings"
        ? `${item.owner}:${item.composition}:${item.operation}:${item.parameter}:${item.dependency ?? ""}:${item.location?.file}:${item.location?.line}:${item.location?.column}`
        : key === "compositionEntries" ? `${item.owner}:${item.name}:${item.location?.file}:${item.location?.line}`
          : `${item.owner}:${item.nodeId}:${item.path}`,
    item,
  ])).values()];
  return { apiVersion: "monoatlas.ports-and-adapters/v1", status,
    boundaries: unique("boundaries"), symbols: unique("symbols"), relations: unique("relations"),
    bindings: unique("bindings"), compositionEntries: unique("compositionEntries"),
    adapterPoints: unique("adapterPoints"), unknown };
}

function relevantGraphUnknown(graph, app, eligibleFiles) {
  return (graph?.unknown ?? []).filter((entry) => {
    const file = entry.path ?? entry.file;
    if (file && !eligibleFiles.has(file)) return false;
    return entry.workspaceId === app.workspaceId || entry.fromWorkspaceId === app.workspaceId ||
      entry.owner?.applicationId === app.id || entry.repositoryOwner?.applicationId === app.id;
  });
}

function unknownAppliesToRule(entry, application) {
  const ruleIds = entry.ruleIds ?? (entry.ruleId ? [entry.ruleId] : entry.rule ? [entry.rule] : null);
  if (ruleIds && !ruleIds.includes(application.ruleId)) return false;
  if (["HTTP-007", "HTTP-008", "HTTP-011", "HTTP-012"].includes(application.ruleId) && entry.reachable === false) return false;
  const file = entry.path ?? entry.file;
  const paths = application.paths ?? [];
  const owner = entry.repositoryOwner ?? entry.owner;
  const scope = application.repositoryScope ?? {};
  if (owner?.applicationId && scope.applicationId && owner.applicationId !== scope.applicationId) return false;
  if (owner?.workspaceId && scope.workspaceId && owner.workspaceId !== scope.workspaceId) return false;
  if (owner?.unitId && scope.unitId && owner.unitId !== scope.unitId) return false;
  if (file) return paths.some((target) => inside(target, file));
  return true;
}

function renderFix(template, templateData = {}) {
  return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_match, key) => {
    if (key === "entrypoint" && typeof templateData.entrypoint === "string" && templateData.entrypoint.length > 0) {
      return templateData.entrypoint;
    }
    return "the declared target";
  });
}

function asDiagnostic(finding, control, ruleApplicationId) {
  const definition = definitions.get(finding.ruleId);
  if (!definition) throw new TypeError(`Unregistered server architecture finding: ${finding.ruleId}`);
  const details = typeof finding.details === "string" ? finding.details : definition.summary;
  const location = finding.path ? { file: finding.path,
    ...(Number.isInteger(finding.line) && finding.line > 0 ? { line: finding.line } : {}),
    ...(Number.isInteger(finding.column) && finding.column > 0 ? { column: finding.column } : {}) } : undefined;
  return createDiagnostic({
    ruleId: finding.ruleId,
    capability: definition.capability ?? `architecture.server.${finding.ruleId.toLowerCase()}`,
    provider: { id: "monoatlas", rule: "server-architecture", version: "1" },
    severity: finding.severity ?? control.severity ?? definition.defaultSeverity ?? "error",
    certainty: definition.certainty ?? "static-approximation",
    ...(location ? { location } : {}),
    message: `${details} ${renderFix(definition.fix, finding.templateData)}`,
    evidence: { ...finding, ...(ruleApplicationId ? { ruleApplicationId } : {}) },
    fix: { available: false, automatic: false },
  });
}

/** Analyze server-owned sources and keep each finding attached to its declared owner/rule. */
export function runWorkspaceServerAnalysis({ root, config, inventory, graph, projects = [], command = "check", eslintArgs = [], resolverContext, analysisScope } = {}) {
  if (typeof root !== "string" || !Array.isArray(inventory?.files)) {
    throw new TypeError("Server analysis requires a repository root and resolved inventory files.");
  }
  const repositoryRoot = path.resolve(root);
  const workspaceResolver = createWorkspaceResolver({ root: repositoryRoot, config, inventory, projects,
    resolverContext: resolverContext ?? createResolverContext() });
  const model = config?.model ?? config;
  const tooling = config?.tooling ?? model?.tooling ?? {};
  const testingDeclaration = config?.testingSystem ?? model?.testingSystem;
  const testingSystem = testingDeclaration ? resolveTestingSystem(model, testingDeclaration) : null;
  const applications = selectedApplications(model?.applications ?? [], analysisScope)
    .filter((app) => app.profile?.id === "node-server");
  const selected = isRepositoryNativeCheckSelected(command, eslintArgs);
  const diagnostics = [];
  const errors = [];
  const execution = [];
  const unknown = [];
  const appResults = [];
  const portGraphs = [];

  for (const app of applications) {
    const owner = app.owner ?? { kind: "application", applicationId: app.id, workspaceId: app.workspaceId };
    const { ownerFiles, files, testPaths, testOwners, testFiles, productionFiles } = selectServerSourceFiles({
      root: repositoryRoot, app, inventory, tooling, testingSystem,
    });
    const applicationsForRules = composeServerRuleApplications({ ...model, tooling }, app);
    const eligibleFiles = new Set(files);
    const appUnknown = relevantGraphUnknown(graph, app, eligibleFiles).map((entry) => ({ ...entry, applicationId: app.id }));
    let portsAndAdapters = { apiVersion: "monoatlas.ports-and-adapters/v1", status: "not-run", boundaries: [], symbols: [], relations: [],
      bindings: [], compositionEntries: [], adapterPoints: [], unknown: [] };
    let evaluation = { findings: [], unknown: [] };
    let effectFacts = { effects: [], unknown: [], errors: [] };
    let fastifyFacts = { routes: [], registrations: [], lifecycle: [], unknown: [], errors: [] };
    let fastifyEvaluation = { findings: [], unknown: [] };
    let knipFacts = { entries: undefined, unknown: [], errors: [] };
    let storageFacts = { facts: [], unknown: [] };
    let storageEvaluation = { findings: [], unknown: [] };
    const portBindingResults = new Map();
    const requiredFiles = applicationsForRules.filter(({ filePresence }) => filePresence).flatMap(({ paths }) => paths);
    const ignoredRequiredFiles = requiredFiles.filter((file) => isIgnoredPath(file, tooling.ignores ?? []));

    const typeSelected = isRepositoryNativeCheckSelected(command, eslintArgs);
    const typeFiles = ownerFiles.filter((file) => !testFiles.has(file.path) &&
      [".cts", ".mts", ".ts", ".tsx"].includes(path.extname(file.path).toLowerCase())).map((file) => file.path);
    const typeFileSet = new Set(typeFiles.map((file) => path.resolve(repositoryRoot, file)));
    const appProjects = projects.filter((project) => {
      const projectRoot = path.resolve(repositoryRoot, project.path);
      return (project.owner?.applicationId === app.id || project.workspaceId === app.workspaceId) &&
        inside(app.root, project.path) && inside(path.resolve(repositoryRoot, app.root), projectRoot);
    });
    const eligibleTypeFiles = [...new Set(appProjects.flatMap((project) => project.fileNames ?? project.files ?? [])
      .map((file) => path.resolve(repositoryRoot, file)).filter((file) => typeFileSet.has(file)))];
    const eligibleTypeFileSet = new Set(eligibleTypeFiles);
    const typeRules = { ...tooling.rules, ...app.rules };
    const typeConfig = { ...tooling, ...config, typeLocality: tooling.typeLocality ?? config?.typeLocality, rules: typeRules };
    const enabledTypeRules = TYPE_LOCALITY_RULE_IDS.filter((ruleId) => getRuleControl(typeRules, ruleId).enabled);
    let typeResult;
    let typeError;
    if (typeSelected && enabledTypeRules.length && typeFiles.length && eligibleTypeFiles.length) {
      try {
        const sourceRoot = app.paths?.source ?? joinWorkspacePath(app.root, app.architecture?.directories?.source ?? "src");
        const publicEntry = app.architecture?.entries?.public;
        const publicApiFiles = !publicEntry ? [] : [...new Set((app.units ?? [])
          .map((unit) => path.resolve(repositoryRoot, unit.path, publicEntry))
          .filter((file) => {
            const relativeFile = path.relative(repositoryRoot, file).split(path.sep).join("/");
            return typeFileSet.has(file) && eligibleTypeFileSet.has(file) && inside(app.root, relativeFile);
          }))];
        typeResult = runWorkspaceTypeLocality({ root: repositoryRoot, repositoryRoot, config: typeConfig,
          projects: appProjects, eligibleFiles: eligibleTypeFiles, requiredFiles: typeFiles, sourceRoots: [sourceRoot],
          publicApiFiles, portReferences: serverPortAdapterReferences(serverPortBoundaryContexts(app)), evidence: {} });
        diagnostics.push(...typeResult.diagnostics);
      } catch (error) {
        typeError = error instanceof Error ? error.message : String(error);
      }
    }
    for (const ruleId of TYPE_LOCALITY_RULE_IDS) {
      const control = getRuleControl(typeRules, ruleId);
      const typePaths = typeFiles;
      const description = `Type-locality for server application ${app.id}.`;
      if (!typeSelected) execution.push(record({ ruleId, owner, status: "not-selected", paths: typePaths, description: `Type-locality was not selected for command "${command}".`, executor: TYPE_LOCALITY_EXECUTOR }));
      else if (!control.enabled) execution.push(record({ ruleId, owner, status: "disabled", paths: typePaths, description: `Rule ${ruleId} is disabled for application ${app.id}.`, executor: TYPE_LOCALITY_EXECUTOR }));
      else if (!typeFiles.length) execution.push(record({ ruleId, owner, status: "not-applicable", paths: [], description: "No server-owned TypeScript source files are in scope.", executor: TYPE_LOCALITY_EXECUTOR }));
      else if (!eligibleTypeFiles.length) {
        const message = `Server application ${app.id} has TypeScript source files but no explicit owned TypeScript project; type-locality coverage is unknown.`;
        errors.push({ stage: "type-locality", message, owner: structuredClone(owner) });
        execution.push(record({ ruleId, owner, status: "failed", paths: typePaths, description, error: message, executor: TYPE_LOCALITY_EXECUTOR }));
      } else if (typeError) {
        errors.push({ stage: "type-locality", message: typeError, owner: structuredClone(owner) });
        execution.push(record({ ruleId, owner, status: "failed", paths: typePaths, description, error: typeError, executor: TYPE_LOCALITY_EXECUTOR }));
      } else execution.push(record({ ruleId, owner, status: "completed", paths: typeResult?.evidence[ruleId]?.paths ?? [], description, executor: TYPE_LOCALITY_EXECUTOR }));
    }

    if (!selected) {
      for (const application of applicationsForRules) {
        const paths = files.filter((file) => (application.paths ?? []).some((scopePath) => inside(scopePath, file)));
        execution.push(record({ ruleId: application.ruleId, ruleApplicationId: application.id, owner: application.repositoryOwner ?? owner,
          status: "not-selected", paths, description: `Server architecture was not selected for command "${command}".` }));
      }
      appResults.push({ id: app.id, owner, status: "not-run", findings: [], unknown: appUnknown });
      unknown.push(...appUnknown);
      continue;
    }

    const sourceUnknown = files.length ? [] : [{ applicationId: app.id, reason: "no-owned-server-source-files" }];
    const boundaryContexts = serverPortBoundaryContexts(app);
    try {
      effectFacts = collectServerEffectFacts({ root: repositoryRoot, files: productionFiles,
        settings: { ...tooling, root: repositoryRoot, resolverContext } });
      if (boundaryContexts.length > 0) {
        portsAndAdapters = collectServerPortAdapterFacts({ root: repositoryRoot,
          settings: { ...tooling, root: repositoryRoot, resolverContext }, files, boundaryContexts,
          resolveTypeSpecifier: workspaceResolver.resolve, contractFiles: productionFiles });
        portGraphs.push(portsAndAdapters);
      }
      const relevantGraph = { ...graph,
        edges: (graph?.edges ?? []).filter((edge) => eligibleFiles.has(edge.path)),
        unknown: appUnknown };
      evaluation = evaluateServerArchitecture({ application: app, graph: relevantGraph,
        effects: effectFacts.effects, portsAndAdapters, testPaths, testOwners, files: productionFiles, ignored: ignoredRequiredFiles });
      const operations = evaluatePortAdapterOperationContracts(portsAndAdapters.contracts);
      evaluation.findings.push(...operations.findings);
      evaluation.unknown.push(...operations.unknown);
      for (const bindingApplication of applicationsForRules.filter(({ ruleId }) => ruleId === "BOUNDARY-063")) {
        const entries = compositionEntriesAt(bindingApplication.controls?.options?.entries ?? [], bindingApplication.paths)
          .filter(({ file }) => !testFiles.has(file));
        if (!entries.length) continue;
        const paths = [...new Set(entries.map(({ file }) => file))].sort();
        const rules = { ...tooling.rules, ...app.rules };
        const activeEntries = entries.filter(({ file }) => isRuleEnabled(rules, bindingApplication.ruleId, file, { root: repositoryRoot }));
        if (!activeEntries.length) {
          portBindingResults.set(bindingApplication.id, { paths, findings: [], unknown: [] });
          continue;
        }
        const unitId = bindingApplication.repositoryScope?.unitId;
        const boundary = (portsAndAdapters.boundaries ?? []).find((entry) => entry.nodeId === "feature.composition" &&
          entry.repositoryOwner?.applicationId === app.id && entry.repositoryOwner?.unitId === unitId);
        if (!boundary) {
          const result = {
            findings: [],
            unknown: activeEntries.map((entry) => ({ owner: bindingApplication.repositoryOwner, file: entry.file,
              entry: entry.export, reason: "configured-composition-owner-boundary-not-observed" })),
            paths,
          };
          portBindingResults.set(bindingApplication.id, result);
          evaluation.unknown.push(...result.unknown.map((item) => ({ ...item, ruleId: "BOUNDARY-063" })));
          continue;
        }
        const result = evaluateCompositionEntries(portsAndAdapters, boundary.owner, activeEntries);
        portBindingResults.set(bindingApplication.id, { ...result, paths });
        evaluation.findings.push(...result.findings);
        evaluation.unknown.push(...result.unknown.map((item) => ({ ...item, ruleId: "BOUNDARY-063" })));
      }
      if (app.architecture.fastify || getRuleControl({ ...tooling.rules, ...app.rules }, "HTTP-009").enabled) {
        const source = { root: repositoryRoot, files: productionFiles, application: app, graph,
          settings: { ...tooling, root: repositoryRoot, resolverContext } };
        fastifyFacts = collectFastifyFacts(source);
        const exportEntry = app.architecture.fastify?.options?.openapiExport?.entry;
        if (exportEntry) fastifyFacts.openapiExport = collectFastifyFacts({ ...source, entry: exportEntry, entryOnly: true });
        const bootstrap = app.architecture.logging?.bootstrap;
        if (bootstrap && app.architecture.logging.requests) {
          const { entryObserved, logging } = collectFastifyFacts({ ...source, bootstrap, entryOnly: true });
          fastifyFacts.loggingBootstrap = { entryObserved, logging };
        }
      }
      if (app.architecture.fastify) {
        knipFacts = collectFastifyKnipEntries({ root: repositoryRoot, tooling, application: app });
      }
      const runtimeFacts = collectServerRuntimeFacts({ root: repositoryRoot, files: productionFiles, application: app,
        graph: relevantGraph, settings: { ...tooling, root: repositoryRoot, resolverContext } });
      fastifyEvaluation = evaluateFastifyArchitecture({ application: app, facts: fastifyFacts, testPaths,
        knipEntries: knipFacts.entries, files: productionFiles, ignored: ignoredRequiredFiles });
      const runtime = evaluateServerRuntime({ application: app, facts: { ...runtimeFacts, files: productionFiles }, graph: relevantGraph,
        ignored: ignoredRequiredFiles });
      storageFacts = collectServerStorageFacts({ root: repositoryRoot, files: productionFiles, application: app });
      storageEvaluation = evaluateServerStorage({ application: app, facts: storageFacts });
      const findings = [...evaluation.findings, ...fastifyEvaluation.findings, ...runtime.findings, ...storageEvaluation.findings];
      const applicationForFinding = (finding) => {
        const candidates = applicationsForRules.filter((entry) => entry.ruleId === finding.ruleId &&
          (entry.paths ?? []).some((target) => inside(target, finding.path)));
        return candidates.find((entry) => finding.method && finding.url && entry.parameters?.routes?.some((route) =>
          route.method === finding.method && route.url === finding.url && joinWorkspacePath(app.root, route.file) === finding.path)) ?? candidates[0];
      };
      const findingsWithApplications = findings.map((finding) => {
        const application = applicationForFinding(finding);
        return { ...finding, ...(application?.id ? { ruleApplicationId: application.id } : {}) };
      });
      diagnostics.push(...findingsWithApplications.flatMap((finding) => {
        const ruleApplication = applicationForFinding(finding);
        if (!ruleApplication) return [];
        const rules = { ...tooling.rules, ...app.rules };
        const control = getRuleControl(rules, finding.ruleId);
        if (!isRuleEnabled(rules, finding.ruleId, finding.path ?? app.root, { root: repositoryRoot })) return [];
        return [asDiagnostic(finding, control, ruleApplication.id)];
      }));
      const observedFileErrors = new Set(effectFacts.errors.map(({ field }) => field).filter((file) => eligibleFiles.has(file)));
      const additionalSourceErrors = [...fastifyFacts.errors, ...runtimeFacts.errors.map((error) => ({ stage: "server-runtime", ...error }))]
        .filter(({ path }) => {
          if (!path || !eligibleFiles.has(path)) return true;
          if (observedFileErrors.has(path)) return false;
          observedFileErrors.add(path);
          return true;
        });
      errors.push(...[...effectFacts.errors, ...additionalSourceErrors, ...knipFacts.errors].map((error) => ({ ...error, owner })));
      const failedPaths = effectFacts.errors.map((error) => error.field).filter(Boolean);
      const portAdapterUnknown = new Set(portsAndAdapters.unknown ?? []);
      const evaluationUnknown = evaluation.unknown.filter((entry) => !portAdapterUnknown.has(entry));
      for (const application of applicationsForRules) {
        const isFastify = fastifyRuleIds.includes(application.ruleId);
        const isRuntime = serverRuntimeRuleIds.includes(application.ruleId);
        const isStorage = serverStorageRuleIds.includes(application.ruleId);
        const transportErrors = isFastify && !application.filePresence ? [...fastifyFacts.errors, ...knipFacts.errors].filter((error) =>
          !error.ruleIds || error.ruleIds.includes(application.ruleId)) : [];
        const declaredPaths = application.paths ?? [];
        const isPortOperation = Object.hasOwn(portAdapterOperationBoundaries, application.ruleId);
        const bindingResult = application.ruleId === "BOUNDARY-063" ? portBindingResults.get(application.id) : null;
        const scopedFiles = application.ruleId === "BOUNDARY-063" ? (bindingResult?.paths ?? []) : application.filePresence ? declaredPaths
          : (isRuntime || isPortOperation ? productionFiles : files).filter((file) => declaredPaths.some((scopePath) => inside(scopePath, file)));
        const rules = { ...tooling.rules, ...app.rules };
        const control = getRuleControl(rules, application.ruleId);
        const hasConfiguredPortAdapterEntries = application.ruleId !== "BOUNDARY-063" || Boolean(bindingResult);
        const activePaths = scopedFiles.filter((file) => isRuleEnabled(rules, application.ruleId, file, { root: repositoryRoot }));
        const runtimeErrors = isRuntime && !application.filePresence && runtimeFacts.errors.some((error) =>
          unknownAppliesToRule(error, application) && activePaths.includes(error.path));
        const status = !control.enabled ? "disabled"
          : !hasConfiguredPortAdapterEntries ? "not-applicable"
          : !scopedFiles.length ? isPortOperation ? "not-applicable" : "unknown"
            : !activePaths.length ? "excepted"
              : runtimeErrors || transportErrors.length || !application.filePresence && !isRuntime &&
                (effectFacts.errors.length && failedPaths.length === 0 || failedPaths.some((failedPath) => activePaths.includes(failedPath)))
                ? "failed" : "completed";
        const scopedUnknown = !hasConfiguredPortAdapterEntries ? [] : application.ruleId === "BOUNDARY-063"
          ? (bindingResult?.unknown ?? []).filter((entry) =>
            isRuleEnabled(rules, application.ruleId, entry.file, { root: repositoryRoot }))
          : isPortOperation ? operations.unknown.filter((entry) =>
            unknownAppliesToRule(entry, application) && activePaths.includes(entry.file))
          : application.filePresence ? [...runtime.unknown, ...evaluationUnknown, ...fastifyEvaluation.unknown]
          .filter((entry) => unknownAppliesToRule(entry, application) && activePaths.includes(entry.path ?? entry.file))
          : isRuntime ? runtime.unknown.filter((entry) =>
          unknownAppliesToRule(entry, application) && isRuleEnabled(rules, application.ruleId, entry.path, { root: repositoryRoot }))
          : isStorage ? storageEvaluation.unknown.filter((entry) => unknownAppliesToRule(entry, application) &&
            isRuleEnabled(rules, application.ruleId, entry.path, { root: repositoryRoot }))
          : [...appUnknown.filter((entry) => unknownAppliesToRule(entry, application)), ...sourceUnknown,
          ...(["ports-and-adapters", "port-adapter-bindings"].includes(application.activation)
            ? (portsAndAdapters.unknown ?? []).filter((entry) => unknownAppliesToRule(entry, application)) : []),
          ...(effectFacts.unknown ?? []).filter((entry) => {
            const file = entry.path ?? entry.file;
            return !file || activePaths.includes(file);
          }),
          ...evaluationUnknown.filter((entry) => {
            const file = entry.path ?? entry.file;
            return unknownAppliesToRule(entry, application) && (!file || activePaths.includes(file));
          }),
          ...(isFastify ? [...(application.ruleId === "HTTP-032" && fastifyFacts.openapiExport ? [] : fastifyFacts.unknown),
            ...fastifyEvaluation.unknown, ...knipFacts.unknown].filter((entry) =>
            unknownAppliesToRule(entry, application) && (!(entry.path ?? entry.file) ||
              activePaths.some((file) => inside(entry.path ?? entry.file, file) || inside(file, entry.path ?? entry.file)))) : [])];
        const finalStatus = status === "completed" && scopedUnknown.length ? "unknown" : status;
        execution.push(record({ ruleId: application.ruleId, ruleApplicationId: application.id, owner: application.repositoryOwner ?? owner, status: finalStatus,
          paths: scopedFiles, description: `Server architecture ${application.activation} for ${app.id}.`,
          ...(finalStatus === "failed" ? { error: "One or more owned source files could not be read or parsed." } : {}) }));
      }
      const openapi = app.architecture.fastify?.openapiEvidence;
      const openapiUnknown = (openapi?.limitations ?? []).map(({ method, url, reason }) => ({
        path: joinWorkspacePath(app.root, openapi.file), applicationId: app.id, method, url, reason,
      }));
      const appEvidenceUnknown = [
        ...appUnknown,
        ...sourceUnknown,
        ...(effectFacts.unknown ?? []).map((entry) => ({ ...entry, applicationId: app.id })),
        ...(portsAndAdapters.unknown ?? []).map((entry) => ({ ...entry, applicationId: app.id })),
        ...storageEvaluation.unknown,
        ...evaluationUnknown.map((entry) => ({ ...entry, applicationId: app.id })),
        ...runtime.unknown.filter((entry) => isRuleEnabled({ ...tooling.rules, ...app.rules }, entry.ruleId, entry.path, { root: repositoryRoot }))
          .map((entry) => ({ ...entry, applicationId: app.id })),
        ...[...fastifyFacts.unknown, ...fastifyEvaluation.unknown, ...knipFacts.unknown].map((entry) => ({ ...entry, applicationId: app.id })),
        ...openapiUnknown,
      ];
      unknown.push(...appEvidenceUnknown);
      appResults.push({ id: app.id, owner, status: effectFacts.errors.length || fastifyFacts.errors.length || knipFacts.errors.length || runtimeFacts.errors.length ? "error"
        : appEvidenceUnknown.length || portsAndAdapters.status === "unknown" ? "unknown" : "observed",
        findings: findingsWithApplications, unknown: appEvidenceUnknown,
        storage: storageFacts,
        ...(app.architecture.fastify ? { fastify: { ...fastifyFacts, ...(openapi ? { openapi } : {}) } } : {}),
        ...(app.architecture.schedule || runtimeFacts.schedule.registrations.length ? { schedule: runtimeFacts.schedule } : {}),
        ...(app.architecture.workers || runtimeFacts.workers.registrations.length ? { workers: runtimeFacts.workers } : {}) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ stage: "server-architecture", code: "provider-error", message, owner });
      for (const application of applicationsForRules) execution.push(record({ ruleId: application.ruleId, ruleApplicationId: application.id,
        owner: application.repositoryOwner ?? owner,
        status: "failed", paths: files.filter((file) => (application.paths ?? []).some((scopePath) => inside(scopePath, file))),
        description: `Server architecture evaluation failed for ${app.id}.`, error: message }));
      unknown.push({ applicationId: app.id, reason: message });
      appResults.push({ id: app.id, owner, status: "error", findings: [], unknown: [{ reason: message }] });
    }
  }

  return { diagnostics, errors, execution, unknown, limitations: selected ? applications.map((app) => ({
    code: "server-static-evidence-boundary",
    owner: app.owner ?? { kind: "application", applicationId: app.id, workspaceId: app.workspaceId },
    message: "Server architecture checks inspect static source facts; runtime behavior, dynamic loading, and TypeScript assignability are not proven.",
  })) : [], server: {
    portsAndAdapters: selected ? mergePortGraphs(portGraphs) : mergePortGraphs([]), applications: appResults,
  } };
}
