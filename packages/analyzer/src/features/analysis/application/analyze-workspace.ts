import { checkCodeGraphSourceIndex } from "#src/features/analysis/application/check-codegraph-source-index.js";
import { checkOperationContracts } from "#src/features/analysis/application/check-operation-contracts.js";
import { isRepositoryNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import type {
  PreparedProviders, Rules, RulesForPath, TestingReply, TestingResponse, WorkspaceContext, WorkspaceError,
  WorkspaceGraph, WorkspaceInventory, WorkspaceNode, WorkspaceOperations, WorkspacePlan, WorkspaceProvider,
  WorkspaceRecord, WorkspaceReply, WorkspaceReport, WorkspaceScope, WorkspaceTask,
} from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { workspaceProviders } from "#src/features/analysis/application/ports/out/workspace-providers-port.js";
import { analysisStages } from "#src/features/analysis/application/stages.js";
import { analysisEvidenceData } from "#src/features/analysis/domain/analysis-evidence.js";
import { resolveWorkspaceAnalysisScope, scopedGraphUnknown } from "#src/features/analysis/domain/analysis-scope.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import { workspaceGraphRuleIds } from "#src/features/architecture/contracts.js";
import {
  packageBoundaryRuleIds, packageFeatureRulePaths, packagePortsEnabled, repositorySystemInputPaths, resolveRepositoryOwner,
} from "#src/features/architecture/index.js";
import type { RepositoryModel } from "#src/features/architecture/index.js";
import { CODEGRAPH_GITIGNORE_PATH, seedDataFingerprint } from "#src/features/architecture/primitives.js";
import { deduplicateDiagnostics, diagnosticsSummary } from "#src/features/diagnostics/index.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { mergeRuleRegistries, validateRuleConfiguration } from "#src/features/rules/validation.js";

function requiredStage(id: string) {
  const stage = analysisStages.find((entry) => entry.id === id);
  if (!stage) throw new TypeError("Missing analysis stage: " + id);
  return stage;
}

const nativeRules = requiredStage("workspace-graph").executors.map((executor) => {
  if (!executor.ruleId) throw new TypeError("Missing workspace graph rule.");
  return executor.ruleId;
});
const codeGraphStage = requiredStage("codegraph-source-index");

function errorMessage(error: unknown): string {
  return typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
    ? error.message : String(error);
}

function testingReply(item: WorkspaceReply): item is TestingReply {
  return item.id === "testing-static";
}

function analysisPolicy(configModel: RepositoryModel): WorkspaceReport["policy"] {
  const configured = configModel.tooling?.rules;
  const globalRules: Rules = configured && typeof configured === "object" ? { ...configured } : {};
  const scopes = [{ kind: "repository", id: "repository", rules: globalRules },
    ...(configModel.applications ?? []).map((application) => ({ kind: "application", id: application.id,
      rules: { ...globalRules, ...(application.rules ?? {}) } }))];
  const controls = scopes.flatMap(({ kind, id, rules }) => Object.entries(rules).map(([ruleId]) => {
    const normalized = getRuleControl(rules, ruleId);
    return { scope: { kind, id }, ruleId, enabled: normalized.enabled,
      severity: normalized.severity, exceptions: normalized.exceptions };
  }));
  controls.sort((left, right) => `${left.scope.kind}:${left.scope.id}:${left.ruleId}`
    .localeCompare(`${right.scope.kind}:${right.scope.id}:${right.ruleId}`, "en"));
  return { apiVersion: "monoatlas.analysis-policy/v1", status: "observed", controls };
}

function errorBelongsToWorkspace(error: WorkspaceError, node: WorkspaceNode, model: RepositoryModel,
  inventory: WorkspaceInventory, contractRule: boolean) {
  if (error.workspaceId === node.id) return true;
  if (inventory.files.some((file) => file.workspaceId === node.id && file.path === error.field)) return true;
  if (!contractRule || typeof error.field !== "string") return false;
  const candidate = error.field.split("#", 1)[0];
  try {
    const owner: Owner | null = resolveRepositoryOwner(model, candidate).owner;
    return owner?.workspaceId === node.id;
  } catch {
    return false;
  }
}

function ownerRules(node: WorkspaceNode, graph: WorkspaceGraph, model: RepositoryModel) {
  const application = model.applications.find((app) => app.workspaceId === node.id);
  const profile = node.owner?.kind === "package" ? "package" : application?.profile.id ?? "repository";
  const ids = workspaceGraphRuleIds(profile, { node, ...graph.packageContractFacts });
  return nativeRules.filter((id) => ids.includes(id) && (id !== "API-020" || !application || application.namedExports));
}

function nativeRecords(inventory: WorkspaceInventory, graph: WorkspaceGraph, rulesForPath: RulesForPath,
  commandSelected: boolean, scope: WorkspaceScope, configModel: RepositoryModel): WorkspaceRecord[] {
  return inventory.nodes.filter((node) => node.managed).flatMap((node) => ownerRules(node, graph, configModel).map((ruleId) => {
    const selected = commandSelected && scope.selectedWorkspaceIds.includes(node.id);
    if (ruleId === "API-015") {
      const manifestPath = node.manifestPath ?? configModel.workspaces?.[node.id]?.manifest;
      const rules = rulesForPath(manifestPath ?? node.root, node.owner);
      const failed = graph.errors.some((error) => error.field === manifestPath);
      const status = !selected ? "not-selected" : !getRuleControl(rules, ruleId).enabled ? "disabled"
        : !manifestPath ? "unknown" : isRuleExcepted(rules, ruleId, manifestPath) ? "excepted" : failed ? "failed" : "completed";
      const incomplete = graph.unknown.some((item) => item.rule === ruleId && item.workspaceId === node.id);
      return {
        executor: { provider: "monoatlas", integration: "native", rule: "workspace-graph" }, ruleId, owner: node.owner, status,
        scope: { kind: "paths", paths: status === "completed" && manifestPath ? [manifestPath] : [],
          coverage: status === "completed" && !incomplete ? "observed" : "unknown",
          description: !manifestPath ? "The workspace inventory did not identify a package manifest."
            : "Coverage follows the public keys of this package manifest, including statically enumerable wildcard targets." },
      };
    }
    const enabled = getRuleControl(rulesForPath(node.root, node.owner), ruleId).enabled;
    const contractRule = ["BOUNDARY-010", "BOUNDARY-045", "BOUNDARY-046", "API-007", "DEPS-016"].includes(ruleId);
    const failed = graph.errors.some((error) => errorBelongsToWorkspace(error, node, configModel, inventory, contractRule));
    if (packageBoundaryRuleIds.includes(ruleId)) {
      const owned = inventory.files.filter(file => file.workspaceId === node.id && !file.testOnly && !file.toolingConfig).map(file => file.path);
      const paths = !selected ? [] : node.owner?.kind === "application" && ruleId === "BOUNDARY-008" ? owned
        : node.owner?.kind === "application" && ["API-020", "API-001", "API-025"].includes(ruleId)
        ? (graph.featureFiles ?? []).filter(file => file.workspaceId === node.id && (file.hasNamedExport !== undefined || ["API-001", "API-025"].includes(ruleId) && file.moduleEntry)).map(file => file.path)
        : packageFeatureRulePaths(node, ruleId, owned);
      const active = paths.filter(path => !isRuleExcepted(rulesForPath(path, node.owner), ruleId, path));
      const status = !selected ? "not-selected" : !enabled ? "disabled" : failed ? "failed"
        : !paths.length ? "not-applicable" : !active.length ? "excepted" : "completed";
      const incomplete = (ruleId.startsWith("BOUNDARY-") || ruleId === "API-021" || ["API-001", "API-025"].includes(ruleId)) &&
        (graph.unknown.some(item => item.fromWorkspaceId === node.id || item.rule === ruleId && item.workspaceId === node.id) ||
          graph.prerequisites.some(item => item.stage === "workspace-resolver" && typeof item.field === "string" && owned.includes(item.field)));
      return {
        executor: { provider: "monoatlas", integration: "native", rule: "workspace-graph" }, ruleId, owner: node.owner, status,
        scope: { kind: "paths", paths: status === "completed" ? active : paths,
          coverage: status === "completed" && !incomplete ? "observed" : "unknown",
          description: "Module boundary checks cover observed source paths, expected entries and resolved local imports." },
      };
    }
    const unknown = contractRule
      ? graph.unknown.some((item) => item.rule !== "API-015" && (item.workspaceId === node.id || item.fromWorkspaceId === node.id || item.rule === ruleId))
      : graph.unknown.some((edge) => edge.fromWorkspaceId === node.id);
    const unresolvedEntry = contractRule && graph.prerequisites.some((item) => item.stage?.startsWith("package-contract-") && item.workspaceId === node.id);
    const declarationPaths = [
      ...(graph.packageContractFacts?.declarationEntries ?? []).filter((entry) => entry.workspaceId === node.id).flatMap((entry) => [entry.target, entry.sourceTarget]),
      ...(graph.packageContractFacts?.declarationEdges ?? []).filter((edge) => edge.surfaceWorkspaceId === node.id).map((edge) => edge.path),
      ...(graph.packageContractFacts?.typeLeaks ?? []).filter((leak) => leak.workspaceId === node.id).map((leak) => leak.path),
    ].filter((path): path is string => typeof path === "string" && path.length > 0);
    const paths = [...new Set([
      ...(selected ? inventory.files.filter((file) => file.workspaceId === node.id).map((file) => file.path) : []),
      ...(selected && ["API-007", "DEPS-016"].includes(ruleId) ? declarationPaths : []),
    ])];
    return {
    executor: { provider: "monoatlas", integration: "native", rule: "workspace-graph" }, ruleId, owner: node.owner,
    status: !selected ? "not-selected" : !enabled ? "disabled" : failed ? "failed" : "completed",
    scope: { kind: "paths", paths,
      coverage: selected && enabled && !failed && !unknown && !unresolvedEntry ? "observed" : "unknown",
      description: contractRule
        ? "Declared package-contract entries or production application roots activate this rule. Coverage follows resolved host-specific entries and recognized import/declaration facts; missing artifacts and unknown resolution stay outside observed coverage."
        : "Recognized workspace import facts only; runtime and type edges remain separate. This record does not cover package capabilities or server architecture." },
  }; }));
}

function scopedContext<T extends object>(context: T, analysisScope: WorkspaceScope) {
  return { ...context, analysisScope };
}

function diagnosticSelected(diagnostic: { location?: { file?: string } }, scope: WorkspaceScope, inventory: WorkspaceInventory) {
  if (scope.full || !diagnostic.location?.file) return true;
  const file = diagnostic.location.file.replaceAll("\\", "/");
  const node = [...inventory.nodes].sort((a, b) => b.root.length - a.root.length)
    .find((node) => node.root === "." || file === node.root || file.startsWith(`${node.root}/`));
  return !node || scope.selectedWorkspaceIds.includes(node.id);
}

function testingOwnerReference(owner?: Owner | null) {
  if (owner?.kind === "repository") return "repository";
  const id = owner?.applicationId ?? owner?.packageId ?? owner?.technicalId;
  return id && owner ? `${owner.kind}:${id}` : null;
}

function projectTestingRecords(records: WorkspaceRecord[], scope: WorkspaceScope, inventory: WorkspaceInventory) {
  const omitted = new Set(scope.omittedWorkspaceIds);
  const omittedOwners = new Set(inventory.nodes.filter(({ id }) => omitted.has(id)).map(({ owner }) => testingOwnerReference(owner)).filter(Boolean));
  return records.map((record) => {
    const selected = typeof record.owner === "string" ? !omittedOwners.has(record.owner)
      : record.owner?.workspaceId === undefined || !omitted.has(record.owner.workspaceId);
    return { ...record, status: selected ? record.status : "not-selected", scope: { ...record.scope,
      ...(selected ? {} : { paths: [], exceptions: [] }),
      coverage: scope.full ? record.scope.coverage : "unknown",
      description: selected ? `${record.scope.description} Analysis scope: ${scope.full ? "full repository" : "selected or affected subset"}.`
        : "Owner omitted from the analysis scope. Testing declarations were still validated against the full repository model.",
    } };
  });
}

function collectStaticTesting(result: WorkspaceReport, { output: testing, error }: TestingResponse, errorIndex: number,
  cache: object[], scope: WorkspaceScope, workspace: WorkspaceInventory) {
  if (error) {
    const { message } = error;
    result.errors.splice(errorIndex, 0, { stage: "testing-system", code: "inspection-error", message });
    result.execution.records.unshift({ executor: { provider: "monoatlas", integration: "native", rule: "testing-system" },
      ruleId: "TEST-008", status: "failed", scope: { kind: "repository", paths: [], coverage: "unknown",
        description: "Test convention inspection did not complete." }, error: { message } });
    return;
  }
  if (testing.syntaxCache) cache.push(testing.syntaxCache);
  result.testing = { apiVersion: "monoatlas.testing-analysis/v1", status: "static", capabilities: testing.capabilities,
    limitations: [...(testing.limitations ?? []),
      "Runner discovery and execution are explicit operations; static analysis does not establish that tests ran.",
      "Code coverage and behavioral requirement evidence are not produced by static analysis."] };
  result.diagnostics.unshift(...testing.diagnostics.filter((diagnostic) => diagnosticSelected(diagnostic, scope, workspace)));
  result.unknown.unshift(...testing.unknown.filter((item) => !item.path || diagnosticSelected({ location: { file: item.path } }, scope, workspace)));
  result.execution.records.unshift(...projectTestingRecords(testing.records, scope, workspace));
  result.errors.splice(errorIndex, 0, ...(testing.errors ?? []).map((issue) => ({ stage: "testing-system", ...issue })));
  if (!scope.full) result.limitations.unshift("Test convention inspection was selected or affected scoped; it does not establish a full repository test gate.");
}

function systemObservedPaths(model: RepositoryModel, inventory: WorkspaceInventory) {
  if (!model.system) return [];
  const owners = new Set(model.applications.filter(({ profile }) => profile?.id === "react-client").map(({ id }) => `application:${id}`));
  for (const operation of Object.values(model.system.operations)) {
    const app = model.applications.find(({ id }) => id === operation.owner);
    if (app) owners.add(`application:${app.id}`);
  }
  for (const consumer of Object.values(model.system.consumers)) {
    if (consumer.ownerKind === "package") owners.add(`package:${consumer.owner}`);
    else {
      const app = model.applications.find(({ id }) => id === consumer.owner);
      if (app) owners.add(`application:${app.id}`);
    }
  }
  for (const contract of Object.values(model.system.contracts)) {
    const pkg = model.packages.find(({ id }) => id === contract.owner);
    if (pkg) owners.add(`package:${pkg.id}`);
  }
  for (const artifact of Object.values(model.system.artifacts)) {
    owners.add(`${artifact.owner.kind}:${artifact.owner.id}`);
  }
  const paths = new Set<string>(repositorySystemInputPaths(model.system));
  for (const file of inventory.files) {
    const resolved = resolveRepositoryOwner(model, file.path);
    const key = resolved.applicationId ? `application:${resolved.applicationId}` : resolved.packageId ? `package:${resolved.packageId}` : null;
    if (key && owners.has(key)) paths.add(file.path);
  }
  return [...paths].sort();
}

export function workspaceEslintArgumentError(command: string, eslintArgs: readonly string[]): string | null {
  if (!["lint", "check"].includes(command) && !eslintArgs.includes("--fix")) return null;
  const allowed = ["--checks-only", "--eslint-only", ...(command === "lint" ? ["--fix"] : [])];
  const unsupported = eslintArgs.filter((argument) => !allowed.includes(argument));
  if (unsupported.length) return `Workspace analysis does not support forwarded ESLint arguments: ${unsupported.join(" ")}. Configure scope and rule controls in .monoatlas; use --checks-only or --eslint-only, and --fix with lint only.`;
  if (eslintArgs.includes("--checks-only") && eslintArgs.some((argument) => ["--eslint-only", "--fix"].includes(argument))) {
    return "--checks-only cannot be used together with --eslint-only or --fix.";
  }
  return null;
}

/** Ownership, observation, evaluation and execution remain separate injected operations. */
export async function analyzeWorkspace(operations: WorkspaceOperations, context: WorkspaceContext): Promise<WorkspaceReport> {
  const planned = await planWorkspace(operations, context);
  if (!planned.execute) return planned;
  await planned.execute();
  return planned.finalize();
}

export async function planWorkspace(operations: WorkspaceOperations, context: WorkspaceContext): Promise<WorkspacePlan | WorkspaceReport> {
  const { root, config, command, eslintArgs = [] } = context;
  const rulesForPath: RulesForPath = (filename, owner) => {
    if (owner?.kind === "repository") return config.tooling.rules;
    const resolved = owner?.applicationId ? owner : resolveRepositoryOwner(config.model, filename);
    const app = resolved.applicationId
      ? config.model.applications.find(({ id }) => id === resolved.applicationId)
      : null;
    return { ...config.tooling.rules, ...(app?.rules ?? {}) };
  };
  const result: WorkspaceReport = { apiVersion: "monoatlas.analysis/v2", ok: false, status: "error", command, root,
    format: config.tooling.tools.output.format, diagnostics: [], errors: [], lintResults: [], policy: analysisPolicy(config.model),
    summary: diagnosticsSummary([]), providerSummary: diagnosticsSummary([]),
    execution: { apiVersion: "monoatlas.execution/v2", records: [] }, coverage: null,
    configuration: { status: "resolved", fingerprint: config.model.fingerprint }, repository: config.model,
    limitations: [], unknown: [], freshness: { status: "unknown", fingerprint: null },
    performance: { apiVersion: "monoatlas.analysis-performance/v1", stages: [], counts: {}, inputFingerprint: null,
      memoryMetric: "Per-process lifetime maxRSS in KiB; CPU excludes descendants. Provider reservations and heap caps do not bound aggregate process-tree RSS." } };
  const measure = <T>(name: string, operation: () => T): T => operations.measure ? operations.measure(name, operation, result.performance.stages) : operation();
  const fingerprint = () => {
    result.evidenceFingerprint = measure("serialize-and-fingerprint", () => operations.evidenceFingerprint?.(result) ?? seedDataFingerprint(analysisEvidenceData(result)));
    return result;
  };
  const argumentError = workspaceEslintArgumentError(command, eslintArgs);
  if (argumentError) {
    result.errors.push({ stage: "eslint", code: "unsupported-arguments", message: argumentError });
    result.execution.records.push({ executor: { provider: "eslint", integration: "command", rule: "eslint" },
      owner: { kind: "repository" }, status: "failed", scope: { kind: "repository", paths: [], coverage: "unknown", description: argumentError }, error: { message: argumentError } });
    return fingerprint();
  }
  let before: string;
  let observedBefore: string | undefined;
  let workspace: WorkspaceInventory;
  let scope: WorkspaceScope;
  try {
    const registry = mergeRuleRegistries(lintMessageRegistry, context.extension?.registry ?? context.extensionRegistry ?? {});
    operations.validateExtensionRegistry?.(registry);
    validateRuleConfiguration(registry, config.tooling.rules);
    for (const app of config.model.applications) validateRuleConfiguration(registry, app.rules);
    before = measure("fingerprint-before", () => operations.fingerprint(root));
    workspace = result.workspace = measure("discovery", () => operations.discover(context));
  } catch (error) {
    result.configuration = { status: "invalid", fingerprint: null };
    result.errors.push({ stage: "workspace-discovery", code: "input-error", message: errorMessage(error) });
    return fingerprint();
  }
  const deferredSymlinkIssues = workspace.issues.filter((issue) => issue.code === "source-symlink");
  result.errors.push(...workspace.issues.filter((issue) => issue.code !== "source-symlink")
    .map((issue) => ({ stage: "workspace-discovery", ...issue })));
  if (result.errors.length) return fingerprint();
  let discovered;
  try { discovered = measure("projects", () => operations.discoverProjects({ ...context, inventory: workspace })); }
  catch (error) {
    result.errors.push({ stage: "workspace-projects", code: "provider-error", message: errorMessage(error) });
    return fingerprint();
  }
  result.errors.push(...discovered.errors);
  const { describeToolchain } = operations;
  if (describeToolchain) {
    try {
      result.toolchain = measure("toolchain", () => describeToolchain.call(operations, { ...context, inventory: workspace, projects: discovered.projects }));
      result.errors.push(...(result.toolchain.errors ?? []).map((error) => ({ stage: "toolchain", ...error })));
    }
    catch (error) { result.errors.push({ stage: "toolchain", code: "identity-error", message: errorMessage(error) }); }
  }
  const selected = isRepositoryNativeCheckSelected(command, eslintArgs);
  const codeGraphSelected = selected && codeGraphStage.commands.includes(command);
  // Affected scope needs the full dependency graph even for a tool-only command.
  let graph: WorkspaceGraph;
  try {
    graph = selected || context.scope?.mode === "affected" ? measure("observe", () => operations.observe({ ...context, inventory: workspace,
      projects: discovered.projects, projectErrors: discovered.errors })) : {
      apiVersion: "monoatlas.workspace-graph/v1", nodes: workspace.nodes, edges: [], manifests: [], projects: [], errors: [], unknown: [], prerequisites: [], status: "not-run",
    };
  } catch (error) {
    result.errors.push({ stage: "workspace-imports", code: "provider-error", message: errorMessage(error) });
    return fingerprint();
  }
  result.graph = graph;
  const testSyntaxCache = workspace.testSyntaxCache ? [workspace.testSyntaxCache] : [];
  try { scope = result.scope = resolveWorkspaceAnalysisScope({ request: context.scope, inventory: workspace, graph, model: config.model }); }
  catch (error) {
    result.errors.push({ stage: "analysis-scope", code: "invalid-scope", message: errorMessage(error) });
    return fingerprint();
  }
  const { runTesting, runProviders, readCodeGraphGitignore, createOperationCollector, runPackagePorts, runExtensionChecks } = operations;
  const pooled = Boolean(operations.prepareProviders || runProviders);
  const testingContext = selected && runTesting && (config.testingSystem ?? config.model?.testingSystem)
    ? { root, config, inventory: workspace, graph, scope, cacheDirectory: context.cacheDirectory }
    : null;
  const testingErrorIndex = result.errors.length;
  if (testingContext && !pooled && runTesting) {
    let response: TestingResponse;
    try {
      response = { output: await measure("testing-static", () => runTesting.call(operations, { ...testingContext, signal: context.signal })) };
    } catch (error) {
      response = { error: { message: error instanceof Error ? error.message : String(error) } };
    }
    collectStaticTesting(result, response, testingErrorIndex, testSyntaxCache, scope, workspace);
  }
  // Jobs need provider compatibility and content identities. The full package
  // file lists belong to the report and its before/after freshness comparison.
  const executionToolchain = result.toolchain && {
    ...result.toolchain,
    providers: result.toolchain.providers.map(({ runtimeDependencies, ...provider }) => {
      void runtimeDependencies;
      return provider;
    }),
  };
  if (eslintArgs.includes("--fix")) {
    if (result.errors.length) return fingerprint();
    // Mutations precede the reporting pass: imports, native checks and freshness
    // must all describe the written sources, with a new resolver context.
    const fixContext = { ...context, inventory: workspace,
      graph, projects: discovered.projects, toolchain: executionToolchain, timeoutMs: context.execution?.timeoutMs };
    const fixErrors: Omit<WorkspaceError, "stage">[] = [];
    const fixProviders: [string, WorkspaceProvider | undefined][] = [["tools", operations.runTools], ["clients", operations.runClients]];
    for (const [id, run] of fixProviders) {
      try {
        if (context.signal?.aborted) throw context.signal.reason ?? new Error("Lint autofix was aborted.");
        const input = scopedContext(fixContext, scope);
        let output;
        if ((context.execution !== undefined || context.signal !== undefined) && runProviders) {
          const [response] = await runProviders.call(operations, { execution: context.execution, signal: context.signal,
            tasks: [{ id, context: input }] });
          if (response.error) {
            fixErrors.push(response.error);
            continue;
          }
          if (testingReply(response)) throw new TypeError("Unexpected testing reply during lint autofix.");
          output = response.output;
        } else {
          if (!run) throw new TypeError("run is not a function");
          output = await run(input);
        }
        fixErrors.push(...output.errors);
      } catch (error) { fixErrors.push({ code: "provider-error", message: errorMessage(error) }); }
    }
    if (!operations.createResolverContext) throw new TypeError("operations.createResolverContext is not a function");
    const analyzed = await analyzeWorkspace(operations, { ...context, eslintArgs: eslintArgs.filter((argument) => argument !== "--fix"),
      resolverContext: operations.createResolverContext() });
    const additionalErrors = fixErrors.filter((error) => !analyzed.errors.some((existing) =>
      existing.message === error.message && seedDataFingerprint(existing.owner ?? null) === seedDataFingerprint(error.owner ?? null)));
    if (additionalErrors.length) {
      analyzed.errors.push(...additionalErrors.map((error) => ({ ...error, stage: "eslint-fix" })));
      analyzed.ok = false;
      analyzed.status = "error";
      analyzed.evidenceFingerprint = operations.evidenceFingerprint?.(analyzed) ?? seedDataFingerprint(analysisEvidenceData(analyzed));
    }
    if (context.signal?.aborted) {
      analyzed.limitations.push("Autofix was interrupted. Earlier writes may have changed files.");
      analyzed.evidenceFingerprint = operations.evidenceFingerprint?.(analyzed) ?? seedDataFingerprint(analysisEvidenceData(analyzed));
    }
    return analyzed;
  }
  result.performance.counts = { files: workspace.files.length, workspaces: workspace.nodes.length,
    edges: graph.edges.length, projects: discovered.projects.length };
  result.performance.inputFingerprint = before;
  const semanticObservation = command !== "typecheck" && operations.observeSemanticPortTypes
    ? measure("semantic-port-types", () => operations.observeSemanticPortTypes!(root, discovered.projects)) : undefined;
  const semanticPortTypes = semanticObservation?.types;
  const semanticFingerprint = semanticObservation?.fingerprint;
  const observedPaths = [...(semanticObservation?.paths ?? []), ...(graph.edges ?? []).flatMap((edge) => [edge.target, edge.sourceTarget, edge.installedManifest].filter((filename): filename is string => Boolean(filename && !filename.startsWith("node:") && !edge.status.includes("builtin")))),
    ...(graph.packageContractFacts?.observedPaths ?? []),
    ...(discovered.observedPaths ?? []),
    ...discovered.projects.flatMap((project) => [project.path, ...project.fileNames]),
    ...(selected ? workspace.files.filter((file) => file.owner?.kind === "application" || file.owner?.kind === "business-unit")
      .filter((file) => config.model.applications.some((app) => app.profile?.id === "node-server" && app.id === file.owner?.applicationId))
      .map((file) => file.path) : []),
    ...(selected ? systemObservedPaths(config.model, workspace) : []),
    ...(codeGraphSelected && readCodeGraphGitignore ? [CODEGRAPH_GITIGNORE_PATH] : [])];
  try { observedBefore = operations.fingerprint(root, observedPaths); }
  catch (error) { result.errors.push({ stage: "workspace-inputs", code: "input-error", message: errorMessage(error) }); }
  const { extension, ...providerContext } = context;
  const baseContext = { ...providerContext, extensionRegistry: extension?.registry ?? context.extensionRegistry ?? {},
    inventory: workspace, graph, projects: discovered.projects, semanticPortTypes,
    timeoutMs: context.execution?.timeoutMs, toolchain: executionToolchain };
  const providerOperations: Pick<WorkspaceOperations, "runTools" | "runClients" | "runServers" | "runSystem"> = operations;
  const providers = workspaceProviders(providerOperations);
  const tasks: WorkspaceTask[] = providers.map(([id]) => ({ id, context: scopedContext(baseContext, scope) }));
  if (testingContext && pooled) tasks.unshift({ id: "testing-static", context: testingContext });
  const identity = operations.providerIdentity?.({ scope, dependencies: observedBefore, semanticFingerprint, toolchain: executionToolchain });
  const request = { execution: context.execution, signal: context.signal, tasks, identity };
  let prepared: PreparedProviders | undefined;
  if (operations.prepareProviders) {
    try {
      prepared = operations.prepareProviders({ ...request, scope, graph, inventory: workspace,
        projects: discovered.projects, toolchain: executionToolchain, dependencies: observedBefore, semanticFingerprint, before,
        inputUnchanged: () => Boolean(observedBefore) && operations.fingerprint(root) === before &&
          operations.fingerprint(root, observedPaths) === observedBefore &&
          (!result.toolchain || Boolean(describeToolchain && seedDataFingerprint(result.toolchain) === seedDataFingerprint(describeToolchain.call(operations, {
            ...context, inventory: workspace, projects: discovered.projects })))) });
    } catch (error) {
      result.errors.push({ stage: "workspace-execution", code: "invalid-execution", message: errorMessage(error) });
      return fingerprint();
    }
  }
  const repository = () => {
    result.errors.push(...graph.errors, ...graph.prerequisites);
    try {
      if (selected) result.diagnostics.push(...measure("evaluate", () => operations.evaluate({ graph, root, rulesForPath }))
        .filter((diagnostic) => diagnosticSelected(diagnostic, scope, workspace)));
    } catch (error) { result.errors.push({ stage: "workspace-graph", code: "evaluation-error", message: errorMessage(error) }); }
    const scopedUnknown = scopedGraphUnknown(scope, workspace, graph).filter((item) => {
      if (item.rule !== "API-015") return true;
      const rules = rulesForPath(item.field ?? "", typeof item.owner === "string" ? undefined : item.owner);
      return selected && getRuleControl(rules, item.rule).enabled && !isRuleExcepted(rules, item.rule, item.field ?? undefined);
    });
    result.unknown.push(...scopedUnknown);
    result.execution.records.push(...nativeRecords(workspace, { ...graph, unknown: scopedUnknown }, rulesForPath, selected, scope, config.model));
    if (readCodeGraphGitignore) {
      const codeGraph = measure(codeGraphStage.id, () => checkCodeGraphSourceIndex(readCodeGraphGitignore,
        { root, rules: config.tooling.rules, selected: codeGraphSelected }));
      result.diagnostics.push(...codeGraph.diagnostics);
      result.errors.push(...codeGraph.errors);
      result.execution.records.push(...codeGraph.execution);
    }
    if (operations.runOwnerChecks) {
      try {
        const checks = measure("owner-checks", () => operations.runOwnerChecks!({ ...baseContext, analysisScope: scope }));
        result.diagnostics.push(...checks.diagnostics);
        result.errors.push(...checks.errors);
        result.unknown.push(...(checks.unknown ?? []));
        result.execution.records.push(...checks.execution);
      } catch (error) {
        result.errors.push({ stage: "owner-checks", code: "input-error", message: errorMessage(error) });
      }
    }
    if (runPackagePorts && config.model.packages.some(({ policy }) => packagePortsEnabled(policy))) {
      try {
        const ports = measure("package-ports-and-adapters", () => runPackagePorts.call(operations, {
          root, config, projects: discovered.projects, graph, selected, scope, inventory: workspace,
          resolverContext: context.resolverContext, semanticPortTypes,
        }));
        result.portsAndAdapters = ports.graph;
        result.diagnostics.push(...ports.diagnostics);
        result.unknown.push(...ports.unknown);
        result.errors.push(...ports.errors);
        result.execution.records.push(...ports.execution);
      } catch (error) {
        result.errors.push({ stage: "package-ports-and-adapters", code: "input-error", message: errorMessage(error) });
      }
    }
    if (createOperationCollector) {
      try {
        const contracts = measure("operation-contracts", () => checkOperationContracts(createOperationCollector,
          { root, config, projects: discovered.projects, selected, scope, inventory: workspace }));
        result.diagnostics.push(...contracts.diagnostics);
        result.errors.push(...contracts.errors);
        result.unknown.push(...contracts.unknown);
        result.execution.records.push(...contracts.execution);
      } catch (error) {
        result.errors.push({ stage: "operation-contracts", code: "input-error", message: errorMessage(error) });
      }
    }
  };
  const extensions = async (signal?: AbortSignal) => {
    if (typeof runExtensionChecks === "function") {
      try {
        const extensionResult = await measure("extension-checks", () => runExtensionChecks.call(operations, {
          root, config, extension, command, eslintArgs, signal,
        }));
        result.diagnostics.push(...extensionResult.diagnostics);
        result.errors.push(...extensionResult.errors);
        result.execution.records.push(...extensionResult.execution);
      } catch (error) {
        result.errors.push({ stage: "extension-check", code: "provider-error", message: errorMessage(error) });
      }
    }
  };
  const execute = async () => {
    if (!prepared) {
      repository();
      await extensions(context.signal);
    }
    let outputs: WorkspaceReply[];
    if (pooled) {
      try {
        if (prepared) outputs = await prepared.execute(repository, extensions);
        else if (runProviders) outputs = await runProviders.call(operations, request);
        else throw new TypeError("Provider dispatch unavailable.");
      } catch (error) {
        outputs = tasks.map(({ id }) => ({ id, error: { code: "invalid-execution", message: errorMessage(error) } }));
      }
    } else {
      outputs = [];
      for (const [id, run] of providers) {
        try { outputs.push({ id, output: await measure(id, () => run(scopedContext(baseContext, scope))) }); }
        catch (error) { outputs.push({ id, error: { code: "provider-error", message: errorMessage(error) } }); }
      }
    }
    for (const item of outputs) {
      if (item.performance) result.performance.stages.push(item.performance);
      if (testingReply(item)) {
        collectStaticTesting(result, item, testingErrorIndex, testSyntaxCache, scope, workspace);
      } else if (!item.error) {
        const output = item.output;
        result.performance.stages.push(...(output.performance?.stages ?? []));
        result.diagnostics.push(...output.diagnostics);
        result.errors.push(...output.errors);
        result.execution.records.push(...output.execution);
        result.limitations.push(...(output.limitations ?? []));
        if (output.projects) graph.typecheckProjects = output.projects;
        if (output.server) result.server = output.server;
        if (output.system) result.system = output.system;
        result.unknown.push(...(output.unknown ?? []));
      } else {
        const error = item.error;
        result.errors.push({ stage: "workspace-execution", provider: item.id, code: error.code, message: errorMessage(error) });
        const integration = `workspace-${item.id}`;
        result.execution.records.push({ executor: { provider: "monoatlas", integration: "composition", rule: integration },
          owner: { kind: "repository" }, status: "failed", scope: { kind: "repository", paths: [], coverage: "unknown", description: "Provider failed before returning owner records." }, error: { message: errorMessage(error) } });
      }
    }
  };
  const finalize = () => {
    for (const { code, message } of operations.cleanupFailures ?? []) {
      if (!result.errors.some((error) => error.code === code && error.message === message)) {
        result.errors.push({ stage: "workspace-execution", code, message });
      }
    }
    if (context.signal?.aborted && !result.errors.some(({ code }) => code === "PROVIDER_CANCELLED")) {
      result.errors.push({ stage: "workspace-execution", code: "PROVIDER_CANCELLED", message: "Analysis was cancelled." });
    }
    if (testSyntaxCache.length) result.performance.testSyntaxCache = testSyntaxCache;
    for (const issue of deferredSymlinkIssues) {
      const checked = result.diagnostics.some((diagnostic) => diagnostic.ruleId === "STRUCTURE-003" &&
        diagnostic.location?.file === issue.field);
      if (!checked) result.errors.push({ stage: "workspace-discovery", ...issue });
    }
    try {
      const [after, observedAfter] = measure("fingerprint-after", () => [operations.fingerprint(root), operations.fingerprint(root, observedPaths)]);
      const toolchainBefore = result.toolchain ? seedDataFingerprint(result.toolchain) : null;
      const toolchainAfter = result.toolchain && describeToolchain ? seedDataFingerprint(measure("toolchain-after", () => describeToolchain.call(operations, { ...context, inventory: workspace, projects: discovered.projects }))) : null;
      const unchanged = observedBefore !== undefined && before === after && observedBefore === observedAfter && toolchainBefore === toolchainAfter &&
        (semanticObservation?.current() ?? true);
      const stable = operations.finish?.(unchanged && !context.signal?.aborted && !result.errors.length, result.performance) ?? true;
      const current = unchanged && stable === true;
      result.freshness = { status: observedBefore === undefined || stable === "unknown" ? "unknown" : current ? "current" : "stale", fingerprint: before, observedFingerprint: after, dependenciesFingerprint: semanticFingerprint ? seedDataFingerprint([observedBefore, semanticFingerprint]) : observedBefore,
        ...(result.toolchain ? { toolchainFingerprint: toolchainBefore, observedToolchainFingerprint: toolchainAfter } : {}) };
      if (!current) result.errors.push({ stage: "workspace-inputs", code: "stale-inputs", message: "Repository inputs changed during analysis; run analysis again against stable inputs." });
    } catch (error) {
      result.errors.push({ stage: "workspace-inputs", code: "input-error", message: errorMessage(error) });
      result.errors.push({ stage: "workspace-inputs", code: "stale-inputs", message: "Repository stability could not be verified." });
    }
    const rawDiagnostics = result.diagnostics;
    measure("aggregation", () => {
      result.diagnostics = deduplicateDiagnostics(result.diagnostics).sort((a, b) =>
        `${a.location?.file ?? ""}:${String(a.location?.line ?? 0).padStart(8, "0")}:${a.ruleId}`.localeCompare(`${b.location?.file ?? ""}:${String(b.location?.line ?? 0).padStart(8, "0")}:${b.ruleId}`));
      result.summary = diagnosticsSummary(result.diagnostics);
      result.providerSummary = result.summary;
      const hasUnreviewedUnknowns = result.unknown.some((fact) => !fact.dynamicLoadReview);
      if (result.unknown.some((fact) => fact.dynamicLoadReview)) {
        result.limitations.push("Reviewed dynamic module loads retain unknown coverage. See /graph/unknown for the load sites and review reasons.");
      }
      result.ok = result.summary.errors === 0 && result.errors.length === 0 && !hasUnreviewedUnknowns;
      result.coverage = { apiVersion: "monoatlas.workspace-coverage/v1", repoWide: false,
        repositoryExecutors: result.execution.records.filter((record) => typeof record.owner === "string" ? record.owner === "repository" : record.owner?.kind === "repository"),
        owners: workspace.nodes.filter((node) => node.managed).map((node) => {
          const selectedOwner = scope.selectedWorkspaceIds.includes(node.id);
          const testingOwner = testingOwnerReference(node.owner);
          return { owner: node.owner, workspaceId: node.id, selected: selectedOwner, status: selectedOwner ? "selected" : "not-selected",
            declared: workspace.files.filter((file) => file.workspaceId === node.id).map((file) => file.path),
            records: result.execution.records.filter(({ owner }) => typeof owner === "string" ? owner === testingOwner :
              owner?.workspaceId === node.id || node.id === "$root" && owner?.kind === "repository") };
        }),
        excluded: workspace.excluded,
        description: "Coverage describes selected executors and observed files per owner; it is not a repository-wide architecture pass." };
      result.status = result.errors.length || result.summary.errors ? "error" : hasUnreviewedUnknowns ? "unknown" : !scope.full || result.limitations.length || result.execution.records.some((record) => record.status !== "completed" || record.scope.coverage === "unknown") ? "partial" : "observed";
    });
    const report = fingerprint();
    prepared?.record(report, rawDiagnostics);
    return report;
  };
  return { execute, finalize };
}
