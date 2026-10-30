import { diagnosticsSummary } from "#src/domain/diagnostics/diagnostic.js";
import { deduplicateDiagnostics } from "#src/domain/diagnostics/deduplicate.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { lintMessageRegistry, validateRuleConfiguration } from "#src/domain/rules/registry/index.js";
import { analysisStages } from "#src/application/analysis/stages.js";
import { packageContractRuleIds } from "#src/domain/architecture/package-contract-graph.js";

const nativeRules = analysisStages.find((stage) => stage.id === "workspace-graph").executors.map((executor) => executor.ruleId);
const ownerRules = (node, graph) => nativeRules.filter((id) => {
  if (["DEPS-003", "DEPS-005"].includes(id)) return true;
  if (id === "DEPS-015") return node.owner?.kind !== "repository";
  if (id === "BOUNDARY-017") return true;
  if (id === "BOUNDARY-018") return node.owner?.kind === "package" && node.packagePolicy?.enabled && node.packagePolicy.allowedDependencies !== null;
  if (id === "BOUNDARY-043") return node.owner?.kind === "application";
  if (["BOUNDARY-010", "BOUNDARY-045", "BOUNDARY-046", "API-007", "DEPS-016"].includes(id)) {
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

function nativeRecords(inventory, graph, rulesForPath, selected) {
  return inventory.nodes.filter((node) => node.managed).flatMap((node) => ownerRules(node, graph).map((ruleId) => {
    const enabled = getRuleControl(rulesForPath(node.root), ruleId).enabled;
    const contractRule = ["BOUNDARY-010", "BOUNDARY-045", "BOUNDARY-046", "API-007", "DEPS-016"].includes(ruleId);
    const failed = graph.errors.some((error) => error.workspaceId === node.id ||
      inventory.files.some((file) => file.workspaceId === node.id && file.path === error.field) ||
      contractRule && typeof error.field === "string" && (error.field === node.root || error.field.startsWith(`${node.root}/`)));
    const unknown = contractRule
      ? graph.unknown.some((item) => item.workspaceId === node.id || item.fromWorkspaceId === node.id || item.rule === ruleId)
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
    executor: { provider: "repoatlas", integration: "native", rule: "workspace-graph" }, ruleId, owner: node.owner,
    status: !selected ? "not-selected" : !enabled ? "disabled" : failed ? "failed" : "completed",
    scope: { kind: "paths", paths,
      coverage: selected && enabled && !failed && !unknown && !unresolvedEntry ? "observed" : "unknown",
      description: contractRule
        ? "Declared package-contract entries or production application roots activate this rule. Coverage follows resolved host-specific entries and recognized import/declaration facts; missing artifacts and unknown resolution stay outside observed coverage."
        : "Recognized workspace import facts only; runtime and type edges remain separate. This record does not cover package capabilities or server architecture." },
  }; }));
}

/** Ownership, observation, evaluation and execution remain separate injected operations. */
export async function analyzeWorkspace(operations, context) {
  const { root, config, command, eslintArgs = [] } = context;
  const rulesForPath = (filename) => {
    const app = config.model.applications.find((entry) => filename === entry.root || filename.startsWith(`${entry.root}/`));
    return { ...config.tooling.rules, ...(app?.rules ?? {}) };
  };
  const result = { apiVersion: "repoatlas.analysis/v2", ok: false, status: "error", command, root,
    format: config.tooling.tools.output.format, diagnostics: [], errors: [], lintResults: [],
    summary: diagnosticsSummary([]), providerSummary: diagnosticsSummary([]),
    execution: { apiVersion: "repoatlas.execution/v2", records: [] }, coverage: null,
    configuration: { status: "resolved", fingerprint: config.model.fingerprint }, repository: config.model,
    limitations: [], unknown: [], freshness: { status: "unknown", fingerprint: null } };
  let before;
  let observedBefore;
  try {
    validateRuleConfiguration(lintMessageRegistry, config.tooling.rules);
    for (const app of config.model.applications) validateRuleConfiguration(lintMessageRegistry, app.rules);
    before = operations.fingerprint(root);
    result.workspace = operations.discover(context);
  } catch (error) {
    result.errors.push({ stage: "workspace-discovery", code: "input-error", message: error.message });
    return result;
  }
  result.errors.push(...result.workspace.issues.map((issue) => ({ stage: "workspace-discovery", ...issue })));
  if (result.errors.length) return result;
  const discovered = operations.discoverProjects({ ...context, inventory: result.workspace });
  result.errors.push(...discovered.errors);
  const selected = ["check", "repo", "lint"].includes(command) && !eslintArgs.includes("--eslint-only");
  const graph = selected ? operations.observe({ ...context, inventory: result.workspace, projects: discovered.projects }) : {
    apiVersion: "repoatlas.workspace-graph/v1", nodes: result.workspace.nodes, edges: [], manifests: [], projects: [], errors: [], unknown: [], prerequisites: [], status: "not-run",
  };
  result.graph = graph;
  const observedPaths = [...(graph.edges ?? []).flatMap((edge) => [edge.target, edge.installedManifest].filter((filename) => filename && !filename.startsWith("node:") && !edge.status.includes("builtin"))),
    ...(graph.packageContractFacts?.observedPaths ?? []),
    ...discovered.projects.flatMap((project) => [project.path, ...project.fileNames])];
  try { observedBefore = operations.fingerprint(root, observedPaths); }
  catch (error) { result.errors.push({ stage: "workspace-inputs", code: "input-error", message: error.message }); }
  result.errors.push(...graph.errors, ...graph.prerequisites);
  try {
    if (selected) result.diagnostics.push(...operations.evaluate({ graph, root, rulesForPath }));
  } catch (error) { result.errors.push({ stage: "workspace-graph", code: "evaluation-error", message: error.message }); }
  result.unknown.push(...graph.unknown);
  result.execution.records.push(...nativeRecords(result.workspace, graph, rulesForPath, selected));
  for (const run of [operations.runTools, operations.runClients]) {
    try {
      const output = await run({ ...context, inventory: result.workspace, graph, projects: discovered.projects });
      result.diagnostics.push(...output.diagnostics);
      result.errors.push(...output.errors);
      result.execution.records.push(...output.execution);
      result.limitations.push(...(output.limitations ?? []));
      if (output.projects) graph.typecheckProjects = output.projects;
    } catch (error) {
      result.errors.push({ stage: "workspace-execution", code: "provider-error", message: error.message });
      result.execution.records.push({ executor: { provider: "repoatlas", integration: "composition", rule: run === operations.runTools ? "workspace-tools" : "workspace-clients" },
        owner: { kind: "repository" }, status: "failed", scope: { kind: "repository", paths: [], coverage: "unknown", description: "Provider failed before returning owner records." }, error: { message: error.message } });
    }
  }
  for (const app of config.model.applications.filter((entry) => entry.support === "contract-only")) {
    result.limitations.push({ owner: app.owner, code: "server-architecture-not-run", message: "R2 observes imports and runs configured tools; server architecture and Fastify recognition are delivered in R4–R5." });
    result.execution.records.push({ executor: { provider: "repoatlas", integration: "architecture", rule: "node-server" }, owner: app.owner,
      status: "unsupported", scope: { kind: "paths", paths: [app.root], coverage: "unknown", description: "Contract-only architecture profile; no client rules assigned." } });
  }
  try {
    const after = operations.fingerprint(root);
    const observedAfter = operations.fingerprint(root, observedPaths);
    const current = before === after && observedBefore === observedAfter;
    result.freshness = { status: current ? "current" : "stale", fingerprint: before, observedFingerprint: after, dependenciesFingerprint: observedBefore };
    if (!current) result.errors.push({ stage: "workspace-inputs", code: "stale-inputs", message: "Repository inputs changed during analysis; run analysis again against stable inputs." });
  } catch (error) { result.errors.push({ stage: "workspace-inputs", code: "input-error", message: error.message }); }
  result.diagnostics = deduplicateDiagnostics(result.diagnostics).sort((a, b) =>
    `${a.location?.file ?? ""}:${String(a.location?.line ?? 0).padStart(8, "0")}:${a.ruleId}`.localeCompare(`${b.location?.file ?? ""}:${String(b.location?.line ?? 0).padStart(8, "0")}:${b.ruleId}`));
  result.summary = diagnosticsSummary(result.diagnostics);
  result.providerSummary = result.summary;
  result.ok = result.summary.errors === 0 && result.errors.length === 0 && result.unknown.length === 0;
  result.coverage = { apiVersion: "repoatlas.workspace-coverage/v1", repoWide: false,
    repositoryExecutors: result.execution.records.filter((record) => record.owner?.kind === "repository"),
    owners: result.workspace.nodes.filter((node) => node.managed).map((node) => ({ owner: node.owner, workspaceId: node.id,
      declared: result.workspace.files.filter((file) => file.workspaceId === node.id).map((file) => file.path),
      records: result.execution.records.filter((record) => record.owner?.workspaceId === node.id || node.id === "$root" && record.owner?.kind === "repository") })),
    excluded: result.workspace.excluded,
    description: "Coverage describes selected executors and observed files per owner; it is not a repository-wide architecture pass." };
  result.status = result.errors.length || result.summary.errors ? "error" : result.unknown.length ? "unknown" : result.limitations.length || result.execution.records.some((record) => record.status !== "completed" || record.scope.coverage === "unknown") ? "partial" : "observed";
  return result;
}
