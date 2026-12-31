import path from "node:path";

import { isRepositoryNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import type { ProviderContext, ProviderOutput, WorkspaceGraph, WorkspaceScope, WorkspaceUnknown } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { evaluateCompositionEntries, mergePortGraphs } from "#src/features/analysis/composition/port-adapter-checks.js";
import { resolverOptions } from "#src/features/analysis/composition/workspace-cache.js";
import { checkWorkspacePortRealizationApplications } from "#src/features/analysis/composition/workspace-port-realization.js";
import { TYPE_LOCALITY_EXECUTOR, TYPE_LOCALITY_RULE_IDS, runWorkspaceTypeLocality } from "#src/features/analysis/composition/workspace-type-locality.js";
import type { Executor, Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import { collectServerEffectFacts } from "#src/features/analysis/infrastructure/eslint/server-effect-facts.js";
import {
  compositionEntriesAt, evaluateFastifyArchitecture, evaluatePortAdapterOperationContracts,
  evaluateServerArchitecture, evaluateServerRuntime, evaluateServerStorage, fastifyRuleIds,
  portAdapterOperationBoundaries, resolveTestingSystem, serverPortBoundaryContexts,
  serverRuntimeRuleIds, serverStorageRuleIds,
} from "#src/features/architecture/index.js";
import type { ResolvedRepositoryApplication } from "#src/features/architecture/index.js";
import { extensionRuleApplications, projectOwnerArchitectureChoices } from "#src/features/architecture/inspection.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { collectFastifyKnipEntries, selectServerSourceFiles } from "#src/features/repository/observations.js";
import {
  collectFastifyFacts, collectServerPortAdapterFacts, collectServerRuntimeFacts, type SemanticPortTypes,
  collectServerStorageFacts, serverPortAdapterReferences,
} from "#src/features/repository/typescript.js";
import { createWorkspaceResolver } from "#src/features/repository/workspace.js";
import { composeServerRuleApplications } from "#src/features/rules/applications.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";

type Server = Parameters<typeof evaluateServerArchitecture>[0]["application"];
type Application = ReturnType<typeof composeServerRuleApplications>[number];
type ScopedOwner = Owner & { unitId?: string };
interface UnknownEntry {
  applicationId?: string;
  ruleIds?: readonly string[];
  ruleId?: string;
  rule?: string;
  reachable?: boolean;
  path?: string | null;
  file?: string;
  repositoryOwner?: ScopedOwner;
  owner?: ScopedOwner | string | null;
  reason?: string | null;
}
interface Finding {
  ruleId: string;
  details?: string;
  path?: string;
  line?: number;
  column?: number;
  severity?: string;
  templateData?: unknown;
  method?: string;
  url?: string;
}
interface RecordInput {
  ruleId: string; ruleApplicationId?: string; owner: Owner; status: ExecutionRecord["status"];
  paths: readonly string[]; description: string; error?: string; executor?: Executor;
}
interface Failure { field?: string; path?: string; message: string; ruleIds?: string[] }
interface Evaluation { findings: Finding[]; unknown: UnknownEntry[] }

function selectedApplications(applications: readonly ResolvedRepositoryApplication[], analysisScope?: WorkspaceScope) {
  if (!analysisScope || analysisScope.full) return applications;
  const selected = new Set(analysisScope.selectedWorkspaceIds ?? []);
  return applications.filter((app) => selected.has(app.workspaceId));
}

const definitions = new Map(collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => [definition.code, definition]));
const inside = (parent: string | null | undefined, child: string | null | undefined) => child === parent || (parent === "."
  ? typeof child === "string" && child.length > 0 && !child.startsWith("/") && !child.split("/").some((part) => part === "." || part === "..")
  : typeof child === "string" && child.startsWith(`${parent}/`));
const joinWorkspacePath = (parent: string, child: string) => parent === "." ? child : `${parent}/${child}`;

function record({ ruleId, ruleApplicationId, owner, status, paths, description, error, executor = { provider: "monoatlas", integration: "native", rule: "server-architecture" } }: RecordInput) {
  return { ...createExecutionRecord({
    executor,
    ruleId, status,
    scope: { kind: "paths", paths, coverage: status === "completed" ? "observed" : "unknown", description },
    ...(error ? { error: { message: error } } : {}),
  }), owner, ...(ruleApplicationId ? { ruleApplicationId } : {}) };
}

function relevantGraphUnknown(graph: WorkspaceGraph, app: Server, eligibleFiles: Set<string>): WorkspaceUnknown[] {
  return (graph?.unknown ?? []).filter((entry) => {
    const file = entry.path ?? entry.file;
    if (file && !eligibleFiles.has(file)) return false;
    return entry.workspaceId === app.workspaceId || entry.fromWorkspaceId === app.workspaceId ||
      (typeof entry.owner !== "string" && entry.owner?.applicationId === app.id) || entry.repositoryOwner?.applicationId === app.id;
  });
}

function unknownAppliesToRule(entry: UnknownEntry, application: Application) {
  const ruleIds = entry.ruleIds ?? (entry.ruleId ? [entry.ruleId] : entry.rule ? [entry.rule] : null);
  if (ruleIds && !ruleIds.includes(application.ruleId)) return false;
  if (["HTTP-007", "HTTP-008", "HTTP-011", "HTTP-012"].includes(application.ruleId) && entry.reachable === false) return false;
  const file = entry.path ?? entry.file;
  const paths = application.paths ?? [];
  const owner = entry.repositoryOwner ?? (typeof entry.owner === "string" ? undefined : entry.owner);
  const scope: ScopedOwner = application.repositoryScope;
  if (owner?.applicationId && scope.applicationId && owner.applicationId !== scope.applicationId) return false;
  if (owner?.workspaceId && scope.workspaceId && owner.workspaceId !== scope.workspaceId) return false;
  if (owner?.unitId && scope.unitId && owner.unitId !== scope.unitId) return false;
  if (file) return paths.some((target) => inside(target, file));
  return true;
}

function renderFix(template: string, templateData: unknown = {}) {
  return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_match, key) => {
    if (key === "entrypoint" && templateData && typeof templateData === "object" && "entrypoint" in templateData && typeof templateData.entrypoint === "string" && templateData.entrypoint.length > 0) {
      return templateData.entrypoint;
    }
    return "the declared target";
  });
}

function asDiagnostic(finding: Finding, control: ReturnType<typeof getRuleControl>, ruleApplicationId: string) {
  const definition = definitions.get(finding.ruleId);
  if (!definition) throw new TypeError(`Unregistered server architecture finding: ${finding.ruleId}`);
  const details = typeof finding.details === "string" ? finding.details : definition.summary;
  const location = finding.path ? { file: finding.path,
    ...(Number.isInteger(finding.line) && (finding.line ?? 0) > 0 ? { line: finding.line } : {}),
    ...(Number.isInteger(finding.column) && (finding.column ?? 0) > 0 ? { column: finding.column } : {}) } : undefined;
  return createDiagnostic({
    ruleId: finding.ruleId,
    capability: definition.capability ?? `architecture.server.${finding.ruleId.toLowerCase()}`,
    provider: { id: "monoatlas", rule: "server-architecture", version: "1" },
    severity: (finding.severity ?? control.severity ?? definition.defaultSeverity ?? "error") as ReturnType<typeof createDiagnostic>["severity"],
    certainty: (definition.certainty ?? "static-approximation") as ReturnType<typeof createDiagnostic>["certainty"],
    ...(location ? { location } : {}),
    message: `${details} ${renderFix(definition.fix, finding.templateData)}`,
    evidence: { ...finding, ...(ruleApplicationId ? { ruleApplicationId } : {}) },
    fix: { available: false, automatic: false },
  });
}

interface ApplicationResult {
  id: string;
  owner: Owner;
  status: "not-run" | "error" | "unknown" | "observed";
  findings: Finding[];
  unknown: UnknownEntry[];
  storage?: ReturnType<typeof collectServerStorageFacts>;
  fastify?: Partial<ReturnType<typeof collectFastifyFacts>> & { openapi?: object };
  schedule?: ReturnType<typeof collectServerRuntimeFacts>["schedule"];
  workers?: ReturnType<typeof collectServerRuntimeFacts>["workers"];
}

type ServerInput = Omit<ProviderContext, "projects" | "analysisScope" | "toolchain" | "command"> &
  Partial<Pick<ProviderContext, "projects" | "analysisScope" | "command">>;

interface ServerAnalysis extends ProviderOutput {
  execution: ReturnType<typeof record>[];
  unknown: UnknownEntry[];
  limitations: { code: string; owner: Owner; message: string }[];
  server: { portsAndAdapters: ReturnType<typeof mergePortGraphs>; applications: ApplicationResult[] };
}

/** Analyze server-owned sources and keep each finding attached to its declared owner/rule. */
export function runWorkspaceServerAnalysis({
  root, config, inventory, graph, projects = [], command = "check", eslintArgs = [], resolverContext, semanticPortTypes, analysisScope,
}: ServerInput): ServerAnalysis {
  if (typeof root !== "string" || !Array.isArray(inventory?.files)) {
    throw new TypeError("Server analysis requires a repository root and resolved inventory files.");
  }
  const repositoryRoot = path.resolve(root);
  const options = resolverOptions({ root: repositoryRoot, config, inventory, projects, resolverContext });
  const workspaceResolver = createWorkspaceResolver(options);
  const model = config?.model ?? config;
  const tooling = config?.tooling ?? model?.tooling ?? {};
  const testingDeclaration = config?.testingSystem ?? model?.testingSystem;
  const testingSystem = testingDeclaration ? resolveTestingSystem(model, testingDeclaration) : null;
  const applications = selectedApplications(model?.applications ?? [], analysisScope)
    .filter((app): app is Server => app.profile?.id === "node-server");
  const ownerChoices = projectOwnerArchitectureChoices({ applications: model?.applications ?? [], packages: model?.packages ?? [], config });
  const realizationApplications = extensionRuleApplications(model, ownerChoices).filter(({ extension }) => extension === "ports-and-adapters");
  const selected = isRepositoryNativeCheckSelected(command, eslintArgs);
  const diagnostics = [];
  const errors = [];
  const execution = [];
  const unknown = [];
  const appResults: ApplicationResult[] = [];
  const portGraphs = [];

  for (const app of applications) {
    const owner = app.owner ?? { kind: "application", applicationId: app.id, workspaceId: app.workspaceId };
    const { ownerFiles, files, testPaths, testOwners, testFiles, productionFiles } = selectServerSourceFiles({
      root: repositoryRoot, app, inventory, tooling, testingSystem,
    });
    const applicationsForRules = composeServerRuleApplications({ ...model, tooling }, app);
    const eligibleFiles = new Set(files);
    const appUnknown = relevantGraphUnknown(graph, app, eligibleFiles).map((entry) => ({ ...entry, applicationId: app.id }));
    const portBindingResults = new Map<string, { paths: string[]; unknown: readonly { file?: string }[]; findings: readonly object[] }>();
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
      const effectFacts = collectServerEffectFacts({ root: repositoryRoot, files: productionFiles,
        settings: { ...tooling, root: repositoryRoot, resolverContext: options.resolverContext } });
      const portsAndAdapters = boundaryContexts.length > 0 ? collectServerPortAdapterFacts({ root: repositoryRoot,
          settings: { ...tooling, root: repositoryRoot, resolverContext: options.resolverContext }, semanticPortTypes: semanticPortTypes as SemanticPortTypes | undefined, files, boundaryContexts,
          resolveTypeSpecifier: workspaceResolver.resolve, contractFiles: productionFiles }) : { ...mergePortGraphs([]), contracts: undefined };
      if (boundaryContexts.length) portGraphs.push(portsAndAdapters);
      const relevantGraph = { ...graph,
        edges: (graph?.edges ?? []).filter((edge): edge is typeof edge & { path: string; host: string } => !!edge.path && eligibleFiles.has(edge.path)),
        unknown: appUnknown.map(value => ({ ...value, path: value.path ?? undefined })) };
      const evaluation: Evaluation = evaluateServerArchitecture({ application: app, graph: relevantGraph as typeof relevantGraph & Parameters<typeof evaluateServerArchitecture>[0]["graph"],
        effects: effectFacts.effects, portsAndAdapters, testPaths, testOwners, files: productionFiles, ignored: ignoredRequiredFiles });
      const operations = evaluatePortAdapterOperationContracts(portsAndAdapters.contracts);
      evaluation.findings.push(...operations.findings);
      evaluation.unknown.push(...operations.unknown);
      for (const bindingApplication of applicationsForRules.filter(({ ruleId }) => ruleId === "BOUNDARY-063")) {
        const entries = compositionEntriesAt((bindingApplication.controls?.options?.entries ?? []) as { file: string; export: string }[], bindingApplication.paths)
          .filter(({ file }) => !testFiles.has(file));
        if (!entries.length) continue;
        const paths = [...new Set(entries.map(({ file }) => file))].sort();
        const rules = { ...tooling.rules, ...app.rules };
        const activeEntries = entries.filter(({ file }) => isRuleEnabled(rules, bindingApplication.ruleId, file, { root: repositoryRoot }));
        if (!activeEntries.length) {
          portBindingResults.set(bindingApplication.id, { paths, findings: [], unknown: [] });
          continue;
        }
        const unitId = bindingApplication.repositoryScope.kind === "business-unit" ? bindingApplication.repositoryScope.unitId : undefined;
        const boundary = (portsAndAdapters.boundaries ?? []).find((entry) => entry.nodeId === "feature.composition" &&
          entry.repositoryOwner && "applicationId" in entry.repositoryOwner && entry.repositoryOwner.applicationId === app.id &&
          "unitId" in entry.repositoryOwner && entry.repositoryOwner.unitId === unitId);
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
      const ownerRealizationApplications = realizationApplications.filter(({ repositoryOwner }) =>
        repositoryOwner.kind === "business-unit" && repositoryOwner.applicationId === app.id);
      const legacyPortEntries = applicationsForRules.filter(({ ruleId }) => ruleId === "BOUNDARY-063")
        .flatMap(({ controls }) => {
          const entries = controls.options.entries;
          return Array.isArray(entries) ? entries.filter((entry): entry is { file: string; export: string } =>
            Boolean(entry) && typeof entry === "object" && typeof (entry as { file?: unknown }).file === "string" &&
            typeof (entry as { export?: unknown }).export === "string") : [];
        });
      const portRealization = checkWorkspacePortRealizationApplications({ graph: portsAndAdapters,
        applications: ownerRealizationApplications, boundary063Entries: legacyPortEntries,
        fullCheck: command === "check" && analysisScope?.full === true });
      diagnostics.push(...portRealization.diagnostics);
      execution.push(...portRealization.execution as typeof execution);
      unknown.push(...(portRealization.unknown ?? []));
      type FastifyFacts = ReturnType<typeof collectFastifyFacts>;
      let fastifyFacts: Pick<FastifyFacts, "routes" | "registrations" | "lifecycle"> & Partial<FastifyFacts> & {
        errors: Failure[]; unknown: UnknownEntry[]; openapiExport?: FastifyFacts; loggingBootstrap?: object;
      } = { routes: [], registrations: [], lifecycle: [], unknown: [], errors: [] };
      if (app.architecture.fastify || getRuleControl({ ...tooling.rules, ...app.rules }, "HTTP-009").enabled) {
        const source = { root: repositoryRoot, files: productionFiles, application: app, graph: graph as WorkspaceGraph & NonNullable<Parameters<typeof collectFastifyFacts>[0]>["graph"],
          settings: { ...tooling, root: repositoryRoot, resolverContext: options.resolverContext } };
        fastifyFacts = collectFastifyFacts(source);
        const exportEntry = app.architecture.fastify?.options?.openapiExport?.entry;
        if (exportEntry) fastifyFacts.openapiExport = collectFastifyFacts({ ...source, entry: exportEntry, entryOnly: true });
        const bootstrap = app.architecture.logging?.bootstrap;
        if (bootstrap && app.architecture.logging?.requests) {
          const observed = collectFastifyFacts({ ...source, bootstrap, entryOnly: true });
          fastifyFacts.loggingBootstrap = { entryObserved: "entryObserved" in observed ? observed.entryObserved : undefined, logging: observed.logging };
        }
      }
      const knipFacts = app.architecture.fastify
        ? collectFastifyKnipEntries({ root: repositoryRoot, tooling: tooling as Parameters<typeof collectFastifyKnipEntries>[0]["tooling"], application: app })
        : { entries: undefined, unknown: [], errors: [] };
      const runtimeFacts = collectServerRuntimeFacts({ root: repositoryRoot, files: productionFiles, application: app,
        graph: relevantGraph, settings: { ...tooling, root: repositoryRoot, resolverContext: options.resolverContext } });
      const fastifyEvaluation: Evaluation = evaluateFastifyArchitecture({ application: app, facts: fastifyFacts, testPaths,
        knipEntries: knipFacts.entries, files: productionFiles, ignored: ignoredRequiredFiles });
      const runtime = evaluateServerRuntime({ application: app, facts: { ...runtimeFacts, files: productionFiles }, graph: relevantGraph,
        ignored: ignoredRequiredFiles });
      const storageFacts = collectServerStorageFacts({ root: repositoryRoot, files: productionFiles, application: app });
      const storageEvaluation: Evaluation = evaluateServerStorage({ application: app, facts: storageFacts });
      const findings = [...evaluation.findings, ...fastifyEvaluation.findings, ...runtime.findings, ...storageEvaluation.findings];
      const applicationForFinding = (finding: Finding) => {
        const candidates = applicationsForRules.filter((entry) => entry.ruleId === finding.ruleId &&
          (entry.paths ?? []).some((target) => inside(target, finding.path)));
        return candidates.find((entry) => finding.method && finding.url && (entry.parameters?.routes as {method: string; url: string; file: string}[] | undefined)?.some((route) =>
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
      errors.push(...[...effectFacts.errors, ...additionalSourceErrors, ...knipFacts.errors].map((error) => ({ ...error, owner, stage: "stage" in error ? error.stage : "server-architecture" })));
      const failedPaths = effectFacts.errors.map((error) => error.field).filter(Boolean);
      const portAdapterUnknown = new Set<object>(portsAndAdapters.unknown ?? []);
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
        // An empty selected set proves absence only when inventory covered the repository
        // and no selection or observation gap can hide files in these boundaries.
        const emptyBoundaryRule = ["API-010", "BOUNDARY-041"].includes(application.ruleId);
        const scopeOwner: ScopedOwner = application.repositoryScope;
        const scopeName = scopeOwner.unitId ? `${app.id}/${scopeOwner.unitId}` : app.id;
        const emptyObservationGap = emptyBoundaryRule && !scopedFiles.length && control.enabled && (() => {
          const unit = scopeOwner.unitId ? app.units.find(({ id }) => id === scopeOwner.unitId) : null;
          const ownedSources = scopeOwner.unitId ? unit && files.some((file) => inside(unit.path, file)) : files.length > 0;
          const overlapsScope = (candidate: string) => declaredPaths.some((target) => inside(target, candidate) || inside(candidate, target));
          const selection = inventory.selection;
          const selectionIncomplete = !selection || selection.scope !== "repository" || selection.status === "unavailable" ||
            selection.limitations.length > 0 || inventory.issues.length > 0 ||
            declaredPaths.some((target) => isIgnoredPath(target, tooling.ignores ?? []) ||
              inventory.repositorySelection && (!inventory.repositorySelection.mayTraverse(target) ||
                !inventory.repositorySelection.classify(target, { directory: true }).visible)) ||
            inventory.excluded.some((entry) => typeof entry === "string" ? overlapsScope(entry) :
              "path" in entry && typeof entry.path === "string" && overlapsScope(entry.path));
          return !ownedSources || selectionIncomplete ||
            (graph?.unknown ?? []).some((entry) => {
              const file = entry.path ?? entry.file;
              return (!file || overlapsScope(file)) && unknownAppliesToRule(entry, application);
            }) || effectFacts.errors.some((entry) => !entry.field || overlapsScope(entry.field)) ||
            (effectFacts.unknown ?? []).some((entry: UnknownEntry) => {
              const file = entry.path ?? entry.file;
              return !file || overlapsScope(file);
            }) || [...(portsAndAdapters.unknown ?? []), ...evaluationUnknown].some((entry: UnknownEntry) => {
              const file = entry.path ?? entry.file;
              return (!file || overlapsScope(file)) && unknownAppliesToRule(entry, application);
            });
        })();
        const runtimeErrors = isRuntime && !application.filePresence && runtimeFacts.errors.some((error) =>
          unknownAppliesToRule(error, application) && activePaths.includes(error.path));
        const status = !control.enabled ? "disabled"
          : !hasConfiguredPortAdapterEntries ? "not-applicable"
          : !scopedFiles.length ? isPortOperation || emptyBoundaryRule && !emptyObservationGap ? "not-applicable" : "unknown"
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
          .filter((entry: UnknownEntry) => unknownAppliesToRule(entry, application) && activePaths.includes(entry.path ?? entry.file ?? ""))
          : isRuntime ? runtime.unknown.filter((entry) =>
          unknownAppliesToRule(entry, application) && isRuleEnabled(rules, application.ruleId, entry.path ?? undefined, { root: repositoryRoot }))
          : isStorage ? storageEvaluation.unknown.filter((entry) => unknownAppliesToRule(entry, application) &&
            isRuleEnabled(rules, application.ruleId, entry.path ?? undefined, { root: repositoryRoot }))
          : [...appUnknown.filter((entry) => unknownAppliesToRule(entry, application)), ...sourceUnknown,
          ...(["ports-and-adapters", "port-adapter-bindings"].includes(application.activation)
            ? (portsAndAdapters.unknown ?? []).filter((entry) => unknownAppliesToRule(entry, application)) : []),
          ...(effectFacts.unknown ?? []).filter((entry: UnknownEntry) => {
            const file = entry.path ?? entry.file;
            return !file || activePaths.includes(file);
          }),
          ...evaluationUnknown.filter((entry) => {
            const file = entry.path ?? entry.file;
            return unknownAppliesToRule(entry, application) && (!file || activePaths.includes(file));
          }),
          ...(isFastify ? [...(application.ruleId === "HTTP-032" && fastifyFacts.openapiExport ? [] : fastifyFacts.unknown),
            ...fastifyEvaluation.unknown, ...knipFacts.unknown].filter((entry: UnknownEntry) =>
            unknownAppliesToRule(entry, application) && (!(entry.path ?? entry.file) ||
              activePaths.some((file) => inside(entry.path ?? entry.file, file) || inside(file, entry.path ?? entry.file)))) : [])];
        const finalStatus = status === "completed" && scopedUnknown.length ? "unknown" : status;
        execution.push(record({ ruleId: application.ruleId, ruleApplicationId: application.id, owner: application.repositoryOwner ?? owner, status: finalStatus,
          paths: scopedFiles, description: emptyBoundaryRule && !scopedFiles.length && control.enabled
            ? status === "not-applicable"
              ? `No eligible ${application.ruleId === "API-010" ? "inbound adapter" : "API or storage infrastructure"} source files were found for ${scopeName}.`
              : `Cannot establish whether ${application.ruleId} has eligible source files for ${scopeName}. Selection or observation is incomplete.`
            : `Server architecture ${application.activation} for ${app.id}.`,
          ...(finalStatus === "failed" ? { error: "One or more owned source files could not be read or parsed." } : {}) }));
      }
      const openapi = (app.architecture.fastify as { openapiEvidence?: {
        file: string; limitations?: {method: string; url: string; reason: string}[];
      }} | undefined)?.openapiEvidence;
      const openapiUnknown = (openapi?.limitations ?? []).map(({ method, url, reason }) => ({
        path: joinWorkspacePath(app.root, openapi!.file), applicationId: app.id, method, url, reason,
      }));
      const appEvidenceUnknown = [
        ...appUnknown,
        ...sourceUnknown,
        ...(effectFacts.unknown ?? []).map((entry) => ({ ...entry, applicationId: app.id })),
        ...(portsAndAdapters.unknown ?? []).map((entry) => ({ ...entry, applicationId: app.id })),
        ...(portRealization.unknown ?? []),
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
