import { checkCodeGraphSourceIndex } from "#src/features/analysis/application/check-codegraph-source-index.js";
import { checkOperationContracts } from "#src/features/analysis/application/check-operation-contracts.js";
import { isRepositoryNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import { workspaceProviders } from "#src/features/analysis/application/ports/out/workspace-providers.js";
import { analysisStages } from "#src/features/analysis/application/stages.js";
import { analysisEvidenceData } from "#src/features/analysis/domain/analysis-evidence.js";
import { resolveWorkspaceAnalysisScope, scopedGraphUnknown } from "#src/features/analysis/domain/analysis-scope.js";
import { CODEGRAPH_GITIGNORE_PATH } from "#src/features/architecture/domain/codegraph-source-index.js";
import { packageContractRuleIds } from "#src/features/architecture/domain/package-contract-graph.js";
import { packagePortsEnabled } from "#src/features/architecture/domain/package-layers.js";
import { resolveRepositoryOwner } from "#src/features/architecture/domain/repository-model.js";
import { seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";
import { repositorySystemInputPaths } from "#src/features/architecture/domain/system-model.js";
import { deduplicateDiagnostics } from "#src/features/diagnostics/domain/deduplicate.js";
import { diagnosticsSummary } from "#src/features/diagnostics/domain/diagnostic.js";
import { mergeRuleRegistries, validateRuleConfiguration } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/domain/rule-controls.js";

const nativeRules = analysisStages.find((stage) => stage.id === "workspace-graph").executors.map((executor) => executor.ruleId);
const codeGraphStage = analysisStages.find((stage) => stage.id === "codegraph-source-index");

function analysisPolicy(configModel) {
  const globalRules = configModel.tooling?.rules ?? {};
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

function errorBelongsToWorkspace(error, node, model, inventory, contractRule) {
  if (error.workspaceId === node.id) return true;
  if (inventory.files.some((file) => file.workspaceId === node.id && file.path === error.field)) return true;
  if (!contractRule || typeof error.field !== "string") return false;
  const candidate = error.field.split("#", 1)[0];
  try {
    return resolveRepositoryOwner(model, candidate).owner?.workspaceId === node.id;
  } catch {
    return false;
  }
}

const ownerRules = (node, graph) => nativeRules.filter((id) => {
  if (["DEPS-003", "DEPS-005"].includes(id)) return true;
  if (id === "DEPS-015") return node.owner?.kind !== "repository";
  if (id === "BOUNDARY-017") return true;
  if (id === "BOUNDARY-018") return node.owner?.kind === "package" && node.packagePolicy?.enabled && node.packagePolicy.allowedDependencies !== null;
  if (id === "BOUNDARY-043") return node.owner?.kind === "application";
  if (["BOUNDARY-010", "BOUNDARY-045", "BOUNDARY-046", "API-007", "API-015", "DEPS-016"].includes(id)) {
    if (id === "BOUNDARY-045" && node.owner?.kind !== "package") {
      return graph.packageContractFacts?.browserRoots?.some((entry) => entry.workspaceId === node.id) ?? false;
    }
    if (["BOUNDARY-010", "BOUNDARY-046"].includes(id) && node.owner?.kind !== "package") {
      return graph.packageContractFacts?.productionRoots?.some((entry) => entry.workspaceId === node.id) ?? false;
    }
    return packageContractRuleIds(node).includes(id);
  }
  return node.owner?.kind === "package";
});

function nativeRecords(inventory, graph, rulesForPath, commandSelected, scope, configModel) {
  return inventory.nodes.filter((node) => node.managed).flatMap((node) => ownerRules(node, graph).map((ruleId) => {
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
        scope: { kind: "paths", paths: status === "completed" ? [manifestPath] : [],
          coverage: status === "completed" && !incomplete ? "observed" : "unknown",
          description: !manifestPath ? "The workspace inventory did not identify a package manifest."
            : "Coverage follows the public keys of this package manifest, including statically enumerable wildcard targets." },
      };
    }
    const enabled = getRuleControl(rulesForPath(node.root, node.owner), ruleId).enabled;
    const contractRule = ["BOUNDARY-010", "BOUNDARY-045", "BOUNDARY-046", "API-007", "DEPS-016"].includes(ruleId);
    const failed = graph.errors.some((error) => errorBelongsToWorkspace(error, node, configModel, inventory, contractRule));
    const unknown = contractRule
      ? graph.unknown.some((item) => item.rule !== "API-015" && (item.workspaceId === node.id || item.fromWorkspaceId === node.id || item.rule === ruleId))
      : graph.unknown.some((edge) => edge.fromWorkspaceId === node.id);
    const unresolvedEntry = contractRule && graph.prerequisites.some((item) => item.stage?.startsWith("package-contract-") && item.workspaceId === node.id);
    const declarationPaths = [
      ...(graph.packageContractFacts?.declarationEntries ?? []).filter((entry) => entry.workspaceId === node.id).flatMap((entry) => [entry.target, entry.sourceTarget]),
      ...(graph.packageContractFacts?.declarationEdges ?? []).filter((edge) => edge.surfaceWorkspaceId === node.id).map((edge) => edge.path),
      ...(graph.packageContractFacts?.typeLeaks ?? []).filter((leak) => leak.workspaceId === node.id).map((leak) => leak.path),
    ].filter((path) => typeof path === "string" && path.length > 0);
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

function scopedContext(context, analysisScope) {
  return { ...context, analysisScope };
}

function diagnosticSelected(diagnostic, scope, inventory) {
  if (scope.full || !diagnostic.location?.file) return true;
  const file = diagnostic.location.file.replaceAll("\\", "/");
  const node = [...inventory.nodes].sort((a, b) => b.root.length - a.root.length)
    .find((node) => node.root === "." || file === node.root || file.startsWith(`${node.root}/`));
  return !node || scope.selectedWorkspaceIds.includes(node.id);
}

function testingOwnerReference(owner) {
  if (owner?.kind === "repository") return "repository";
  const id = owner?.applicationId ?? owner?.packageId ?? owner?.technicalId;
  return id ? `${owner.kind}:${id}` : null;
}

function projectTestingRecords(records, scope, inventory) {
  const omitted = new Set(scope.omittedWorkspaceIds);
  const omittedOwners = new Set(inventory.nodes.filter(({ id }) => omitted.has(id)).map(({ owner }) => testingOwnerReference(owner)).filter(Boolean));
  return records.map((record) => {
    const selected = !omittedOwners.has(record.owner) && !omitted.has(record.owner?.workspaceId);
    return { ...record, status: selected ? record.status : "not-selected", scope: { ...record.scope,
      ...(selected ? {} : { paths: [], exceptions: [] }),
      coverage: scope.full ? record.scope.coverage : "unknown",
      description: selected ? `${record.scope.description} Analysis scope: ${scope.full ? "full repository" : "selected or affected subset"}.`
        : "Owner omitted from the analysis scope. Testing declarations were still validated against the full repository model.",
    } };
  });
}

function collectStaticTesting(result, { output: testing, error }, errorIndex, cache) {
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
  result.diagnostics.unshift(...testing.diagnostics.filter((diagnostic) => diagnosticSelected(diagnostic, result.scope, result.workspace)));
  result.unknown.unshift(...testing.unknown.filter((item) => !item.path || diagnosticSelected({ location: { file: item.path } }, result.scope, result.workspace)));
  result.execution.records.unshift(...projectTestingRecords(testing.records, result.scope, result.workspace));
  result.errors.splice(errorIndex, 0, ...(testing.errors ?? []).map((issue) => ({ stage: "testing-system", ...issue })));
  if (!result.scope.full) result.limitations.unshift("Test convention inspection was selected or affected scoped; it does not establish a full repository test gate.");
}

function systemObservedPaths(model, inventory) {
  if (!model.system) return [];
  const owners = new Set(model.applications.filter(({ profile }) => profile?.id === "react-client").map(({ id }) => `application:${id}`));
  for (const operation of Object.values(model.system.operations)) {
    const app = model.applications.find(({ id }) => id === operation.owner);
    if (app) owners.add(`application:${app.id}`);
  }
  for (const consumer of Object.values(model.system.consumers)) {
    const app = model.applications.find(({ id }) => id === consumer.owner);
    if (app) owners.add(`application:${app.id}`);
  }
  for (const contract of Object.values(model.system.contracts)) {
    const pkg = model.packages.find(({ id }) => id === contract.owner);
    if (pkg) owners.add(`package:${pkg.id}`);
  }
  for (const artifact of Object.values(model.system.artifacts)) {
    owners.add(`${artifact.owner.kind}:${artifact.owner.id}`);
  }
  const paths = new Set(repositorySystemInputPaths(model.system));
  for (const file of inventory.files) {
    const resolved = resolveRepositoryOwner(model, file.path);
    const key = resolved.applicationId ? `application:${resolved.applicationId}` : resolved.packageId ? `package:${resolved.packageId}` : null;
    if (key && owners.has(key)) paths.add(file.path);
  }
  return [...paths].sort();
}

export function workspaceEslintArgumentError(command, eslintArgs) {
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
export async function analyzeWorkspace(operations, context) {
  const { root, config, command, eslintArgs = [] } = context;
  const rulesForPath = (filename, owner) => {
    if (owner?.kind === "repository") return config.tooling.rules;
    const resolved = owner?.applicationId ? owner : resolveRepositoryOwner(config.model, filename);
    const app = resolved.applicationId
      ? config.model.applications.find(({ id }) => id === resolved.applicationId)
      : null;
    return { ...config.tooling.rules, ...(app?.rules ?? {}) };
  };
  const result = { apiVersion: "monoatlas.analysis/v2", ok: false, status: "error", command, root,
    format: config.tooling.tools.output.format, diagnostics: [], errors: [], lintResults: [], policy: analysisPolicy(config.model),
    summary: diagnosticsSummary([]), providerSummary: diagnosticsSummary([]),
    execution: { apiVersion: "monoatlas.execution/v2", records: [] }, coverage: null,
    configuration: { status: "resolved", fingerprint: config.model.fingerprint }, repository: config.model,
    limitations: [], unknown: [], freshness: { status: "unknown", fingerprint: null } };
  result.performance = { apiVersion: "monoatlas.analysis-performance/v1", stages: [], counts: {}, inputFingerprint: null,
    memoryMetric: "Per-process lifetime maxRSS in KiB; CPU excludes descendants. Provider reservations and heap caps do not bound aggregate process-tree RSS." };
  const measure = (name, operation) => operations.measure ? operations.measure(name, operation, result.performance.stages) : operation();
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
  let before;
  let observedBefore;
  try {
    const registry = mergeRuleRegistries(lintMessageRegistry, context.extension?.registry ?? context.extensionRegistry ?? {});
    operations.validateExtensionRegistry?.(registry);
    validateRuleConfiguration(registry, config.tooling.rules);
    for (const app of config.model.applications) validateRuleConfiguration(registry, app.rules);
    before = measure("fingerprint-before", () => operations.fingerprint(root));
    result.workspace = measure("discovery", () => operations.discover(context));
  } catch (error) {
    result.configuration = { status: "invalid", fingerprint: null };
    result.errors.push({ stage: "workspace-discovery", code: "input-error", message: error.message });
    return fingerprint();
  }
  const deferredSymlinkIssues = result.workspace.issues.filter((issue) => issue.code === "source-symlink");
  result.errors.push(...result.workspace.issues.filter((issue) => issue.code !== "source-symlink")
    .map((issue) => ({ stage: "workspace-discovery", ...issue })));
  if (result.errors.length) return fingerprint();
  let discovered;
  try { discovered = measure("projects", () => operations.discoverProjects({ ...context, inventory: result.workspace })); }
  catch (error) {
    result.errors.push({ stage: "workspace-projects", code: "provider-error", message: error.message });
    return fingerprint();
  }
  result.errors.push(...discovered.errors);
  if (operations.describeToolchain) {
    try {
      result.toolchain = measure("toolchain", () => operations.describeToolchain({ ...context, inventory: result.workspace, projects: discovered.projects }));
      result.errors.push(...(result.toolchain.errors ?? []).map((error) => ({ stage: "toolchain", ...error })));
    }
    catch (error) { result.errors.push({ stage: "toolchain", code: "identity-error", message: error.message }); }
  }
  const selected = isRepositoryNativeCheckSelected(command, eslintArgs);
  const codeGraphSelected = selected && codeGraphStage.commands.includes(command);
  // Affected scope needs the full dependency graph even for a tool-only command.
  let graph;
  try {
    graph = selected || context.scope?.mode === "affected" ? measure("observe", () => operations.observe({ ...context, inventory: result.workspace,
      projects: discovered.projects, projectErrors: discovered.errors })) : {
      apiVersion: "monoatlas.workspace-graph/v1", nodes: result.workspace.nodes, edges: [], manifests: [], projects: [], errors: [], unknown: [], prerequisites: [], status: "not-run",
    };
  } catch (error) {
    result.errors.push({ stage: "workspace-imports", code: "provider-error", message: error.message });
    return fingerprint();
  }
  result.graph = graph;
  const testSyntaxCache = [result.workspace.testSyntaxCache].filter(Boolean);
  try { result.scope = resolveWorkspaceAnalysisScope({ request: context.scope, inventory: result.workspace, graph, model: config.model }); }
  catch (error) {
    result.errors.push({ stage: "analysis-scope", code: "invalid-scope", message: error.message });
    return fingerprint();
  }
  const pooled = (context.execution !== undefined || context.signal !== undefined || operations.planProviders) && operations.runProviders;
  const testingContext = selected && operations.runTesting && (config.testingSystem ?? config.model?.testingSystem)
    ? { root, config, inventory: result.workspace, graph, scope: result.scope, cacheDirectory: context.cacheDirectory }
    : null;
  const testingErrorIndex = result.errors.length;
  if (testingContext && !pooled) {
    let response;
    try {
      response = { output: await measure("testing-static", () => operations.runTesting({ ...testingContext, signal: context.signal })) };
    } catch (error) {
      response = { error: { message: error instanceof Error ? error.message : String(error) } };
    }
    collectStaticTesting(result, response, testingErrorIndex, testSyntaxCache);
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
    const fixContext = { ...context, inventory: result.workspace,
      graph, projects: discovered.projects, toolchain: executionToolchain, timeoutMs: context.execution?.timeoutMs };
    const fixErrors = [];
    for (const [id, run] of [["tools", operations.runTools], ["clients", operations.runClients]]) {
      try {
        if (context.signal?.aborted) throw context.signal.reason ?? new Error("Lint autofix was aborted.");
        const input = scopedContext(fixContext, result.scope);
        let output;
        if ((context.execution !== undefined || context.signal !== undefined) && operations.runProviders) {
          const [response] = await operations.runProviders({ execution: context.execution, signal: context.signal,
            tasks: [{ id, context: input }] });
          if (response.error) {
            fixErrors.push(response.error);
            continue;
          }
          output = response.output;
        } else output = await run(input);
        fixErrors.push(...output.errors);
      } catch (error) { fixErrors.push({ code: "provider-error", message: error.message }); }
    }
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
    return analyzed;
  }
  result.performance.counts = { files: result.workspace.files.length, workspaces: result.workspace.nodes.length,
    edges: graph.edges.length, projects: discovered.projects.length };
  result.performance.inputFingerprint = before;
  const observedPaths = [...(graph.edges ?? []).flatMap((edge) => [edge.target, edge.installedManifest].filter((filename) => filename && !filename.startsWith("node:") && !edge.status.includes("builtin"))),
    ...(graph.packageContractFacts?.observedPaths ?? []),
    ...(discovered.observedPaths ?? []),
    ...discovered.projects.flatMap((project) => [project.path, ...project.fileNames]),
    ...(selected ? result.workspace.files.filter((file) => file.owner?.kind === "application" || file.owner?.kind === "business-unit")
      .filter((file) => config.model.applications.some((app) => app.profile?.id === "node-server" && app.id === file.owner?.applicationId))
      .map((file) => file.path) : []),
    ...(selected ? systemObservedPaths(config.model, result.workspace) : []),
    ...(codeGraphSelected && operations.readCodeGraphGitignore ? [CODEGRAPH_GITIGNORE_PATH] : [])];
  try { observedBefore = operations.fingerprint(root, observedPaths); }
  catch (error) { result.errors.push({ stage: "workspace-inputs", code: "input-error", message: error.message }); }
  result.errors.push(...graph.errors, ...graph.prerequisites);
  try {
    if (selected) result.diagnostics.push(...measure("evaluate", () => operations.evaluate({ graph, root, rulesForPath }))
      .filter((diagnostic) => diagnosticSelected(diagnostic, result.scope, result.workspace)));
  } catch (error) { result.errors.push({ stage: "workspace-graph", code: "evaluation-error", message: error.message }); }
  const scopedUnknown = scopedGraphUnknown(result.scope, result.workspace, graph).filter((item) => {
    if (item.rule !== "API-015") return true;
    const rules = rulesForPath(item.field, item.owner);
    return selected && getRuleControl(rules, item.rule).enabled && !isRuleExcepted(rules, item.rule, item.field);
  });
  result.unknown.push(...scopedUnknown);
  result.execution.records.push(...nativeRecords(result.workspace, { ...graph, unknown: scopedUnknown }, rulesForPath, selected, result.scope, config.model));
  if (operations.readCodeGraphGitignore) {
    const codeGraph = measure(codeGraphStage.id, () => checkCodeGraphSourceIndex(operations.readCodeGraphGitignore,
      { root, rules: config.tooling.rules, selected: codeGraphSelected }));
    result.diagnostics.push(...codeGraph.diagnostics);
    result.errors.push(...codeGraph.errors);
    result.execution.records.push(...codeGraph.execution);
  }
  if (operations.runPackagePorts && config.model.packages.some(({ policy }) => packagePortsEnabled(policy))) {
    try {
      const ports = measure("package-ports-and-adapters", () => operations.runPackagePorts({
        root, config, projects: discovered.projects, graph, selected, scope: result.scope, inventory: result.workspace,
        resolverContext: context.resolverContext,
      }));
      result.portsAndAdapters = ports.graph;
      result.diagnostics.push(...ports.diagnostics);
      result.unknown.push(...ports.unknown);
      result.errors.push(...ports.errors);
      result.execution.records.push(...ports.execution);
    } catch (error) {
      result.errors.push({ stage: "package-ports-and-adapters", code: "input-error", message: error.message });
    }
  }
  if (operations.createOperationCollector) {
    try {
      const contracts = measure("operation-contracts", () => checkOperationContracts(operations.createOperationCollector,
        { root, config, projects: discovered.projects, selected, scope: result.scope, inventory: result.workspace }));
      result.diagnostics.push(...contracts.diagnostics);
      result.errors.push(...contracts.errors);
      result.unknown.push(...contracts.unknown);
      result.execution.records.push(...contracts.execution);
    } catch (error) {
      result.errors.push({ stage: "operation-contracts", code: "input-error", message: error.message });
    }
  }
  const { extension, ...providerContext } = context;
  if (typeof operations.runExtensionChecks === "function") {
    try {
      const extensionResult = await measure("extension-checks", () => operations.runExtensionChecks({
        root, config, extension, command, eslintArgs,
      }));
      result.diagnostics.push(...extensionResult.diagnostics);
      result.errors.push(...extensionResult.errors);
      result.execution.records.push(...extensionResult.execution);
    } catch (error) {
      result.errors.push({ stage: "extension-check", code: "provider-error", message: error.message });
    }
  }
  const baseContext = { ...providerContext, extensionRegistry: extension?.registry ?? context.extensionRegistry ?? {},
    inventory: result.workspace, graph, projects: discovered.projects,
    timeoutMs: context.execution?.timeoutMs, toolchain: executionToolchain };
  const providers = workspaceProviders(operations);
  let outputs;
  if (pooled) {
    const tasks = providers.map(([id]) => ({ id, context: scopedContext(baseContext, result.scope) }));
    if (testingContext) tasks.unshift({ id: "testing-static", context: testingContext });
    try {
      const identity = operations.providerIdentity?.({ scope: result.scope, dependencies: observedBefore, toolchain: executionToolchain });
      outputs = await operations.runProviders({ execution: context.execution, signal: context.signal, tasks, identity });
    } catch (error) {
      outputs = tasks.map(({ id }) => ({ id, error: { code: "invalid-execution", message: error.message } }));
    }
  } else {
    outputs = [];
    for (const [id, run] of providers) {
      try { outputs.push({ id, output: await measure(id, () => run(scopedContext(baseContext, result.scope))) }); }
      catch (error) { outputs.push({ id, error: { code: "provider-error", message: error.message } }); }
    }
  }
  for (const item of outputs) {
    if (item.performance) result.performance.stages.push(item.performance);
    if (item.id === "testing-static") {
      collectStaticTesting(result, item, testingErrorIndex, testSyntaxCache);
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
      result.errors.push({ stage: "workspace-execution", provider: item.id, code: error.code, message: error.message });
      const integration = `workspace-${item.id}`;
      result.execution.records.push({ executor: { provider: "monoatlas", integration: "composition", rule: integration },
        owner: { kind: "repository" }, status: "failed", scope: { kind: "repository", paths: [], coverage: "unknown", description: "Provider failed before returning owner records." }, error: { message: error.message } });
    }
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
    const toolchainAfter = result.toolchain ? seedDataFingerprint(measure("toolchain-after", () => operations.describeToolchain({ ...context, inventory: result.workspace, projects: discovered.projects }))) : null;
    const unchanged = before === after && observedBefore === observedAfter && toolchainBefore === toolchainAfter;
    const stable = operations.finish?.(unchanged && !result.errors.length, result.performance) ?? true;
    const current = unchanged && stable;
    result.freshness = { status: current ? "current" : "stale", fingerprint: before, observedFingerprint: after, dependenciesFingerprint: observedBefore,
      ...(result.toolchain ? { toolchainFingerprint: toolchainBefore, observedToolchainFingerprint: toolchainAfter } : {}) };
    if (!current) result.errors.push({ stage: "workspace-inputs", code: "stale-inputs", message: "Repository inputs changed during analysis; run analysis again against stable inputs." });
  } catch (error) { result.errors.push({ stage: "workspace-inputs", code: "input-error", message: error.message }); }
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
    repositoryExecutors: result.execution.records.filter((record) => record.owner?.kind === "repository" || record.owner === "repository"),
    owners: result.workspace.nodes.filter((node) => node.managed).map((node) => {
      const selectedOwner = result.scope.selectedWorkspaceIds.includes(node.id);
      const testingOwner = testingOwnerReference(node.owner);
      return { owner: node.owner, workspaceId: node.id, selected: selectedOwner, status: selectedOwner ? "selected" : "not-selected",
        declared: result.workspace.files.filter((file) => file.workspaceId === node.id).map((file) => file.path),
        records: result.execution.records.filter(({ owner }) => owner?.workspaceId === node.id ||
          typeof owner === "string" && owner === testingOwner || node.id === "$root" && owner?.kind === "repository") };
    }),
    excluded: result.workspace.excluded,
    description: "Coverage describes selected executors and observed files per owner; it is not a repository-wide architecture pass." };
  result.status = result.errors.length || result.summary.errors ? "error" : hasUnreviewedUnknowns ? "unknown" : !result.scope.full || result.limitations.length || result.execution.records.some((record) => record.status !== "completed" || record.scope.coverage === "unknown") ? "partial" : "observed";
  });
  return fingerprint();
}
