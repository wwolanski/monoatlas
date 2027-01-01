import { checkCodeGraphSourceIndex } from "#src/features/analysis/application/check-codegraph-source-index.js";
import { checkOperationContracts } from "#src/features/analysis/application/check-operation-contracts.js";
import { errorMessage } from "#src/features/analysis/application/observe-workspace.js";
import type {
  ProviderContext, ProviderOutput, RulesForPath, WorkspaceContext, WorkspaceError, WorkspaceGraph,
  WorkspaceInventory, WorkspaceNode, WorkspaceOperations, WorkspaceScope, WorkspaceRecord,
} from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { analysisStages } from "#src/features/analysis/application/stages.js";
import { scopedGraphUnknown } from "#src/features/analysis/domain/analysis-scope.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import { workspaceGraphRuleIds } from "#src/features/architecture/contracts.js";
import {
  packageBoundaryRuleIds, packageFeatureRulePaths, packagePortsEnabled, resolveRepositoryOwner,
} from "#src/features/architecture/index.js";
import type { RepositoryModel } from "#src/features/architecture/index.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";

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

function manifestRecord(node: WorkspaceNode, graph: WorkspaceGraph, rulesForPath: RulesForPath,
  selected: boolean, configModel: RepositoryModel, ruleId: string): WorkspaceRecord {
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

function packageBoundaryRecord(node: WorkspaceNode, ruleId: string, graph: WorkspaceGraph, inventory: WorkspaceInventory,
  rulesForPath: RulesForPath, selected: boolean, enabled: boolean, failed: boolean): WorkspaceRecord {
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

function otherNativeRecord(node: WorkspaceNode, ruleId: string, graph: WorkspaceGraph,
  inventory: WorkspaceInventory, rulesForPath: RulesForPath, selected: boolean,
  configModel: RepositoryModel): WorkspaceRecord {
    const enabled = getRuleControl(rulesForPath(node.root, node.owner), ruleId).enabled;
    const contractRule = ["BOUNDARY-010", "BOUNDARY-045", "BOUNDARY-046", "API-007", "DEPS-016"].includes(ruleId);
    const failed = graph.errors.some((error) => errorBelongsToWorkspace(error, node, configModel, inventory, contractRule));
    if (packageBoundaryRuleIds.includes(ruleId)) {
      return packageBoundaryRecord(node, ruleId, graph, inventory, rulesForPath, selected, enabled, failed);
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
  };
}

function nativeRecords(inventory: WorkspaceInventory, graph: WorkspaceGraph, rulesForPath: RulesForPath,
  commandSelected: boolean, scope: WorkspaceScope, configModel: RepositoryModel): WorkspaceRecord[] {
  return inventory.nodes.filter((node) => node.managed).flatMap((node) => ownerRules(node, graph, configModel).map((ruleId) => {
    const selected = commandSelected && scope.selectedWorkspaceIds.includes(node.id);
    return ruleId === "API-015"
      ? manifestRecord(node, graph, rulesForPath, selected, configModel, ruleId)
      : otherNativeRecord(node, ruleId, graph, inventory, rulesForPath, selected, configModel);
  }));
}


export function diagnosticSelected(diagnostic: { location?: { file?: string } }, scope: WorkspaceScope, inventory: WorkspaceInventory): boolean {
  if (scope.full || !diagnostic.location?.file) return true;
  const file = diagnostic.location.file.replaceAll("\\", "/");
  const node = [...inventory.nodes].sort((a, b) => b.root.length - a.root.length)
    .find((node) => node.root === "." || file === node.root || file.startsWith(`${node.root}/`));
  return !node || scope.selectedWorkspaceIds.includes(node.id);
}


export function runRepositoryChecks(
  operations: Pick<WorkspaceOperations,
    "evaluate" | "readCodeGraphGitignore" | "runOwnerChecks" | "runPackagePorts" | "createOperationCollector">,
  input: {
    context: WorkspaceContext;
    baseContext: ProviderContext;
    selected: boolean;
    codeGraphSelected: boolean;
    rulesForPath: RulesForPath;
  },
  measure: <T>(name: string, operation: () => T) => T,
): ProviderOutput & { portsAndAdapters?: object } {
  const { context, baseContext, selected, codeGraphSelected, rulesForPath } = input;
  const { root, config } = context;
  const { graph, inventory, analysisScope: scope, projects } = baseContext;
  const result: ProviderOutput & { portsAndAdapters?: object } = { diagnostics: [], errors: [], execution: [], unknown: [] };
  result.errors.push(...graph.errors, ...graph.prerequisites);
  try {
    if (selected) result.diagnostics.push(...measure("evaluate", () => operations.evaluate({ graph, root, rulesForPath }))
      .filter((diagnostic) => diagnosticSelected(diagnostic, scope, inventory)));
  } catch (error) {
    result.errors.push({ stage: "workspace-graph", code: "evaluation-error", message: errorMessage(error) });
  }
  const scopedUnknown = scopedGraphUnknown(scope, inventory, graph).filter((item) => {
    if (item.rule !== "API-015") return true;
    const rules = rulesForPath(item.field ?? "", typeof item.owner === "string" ? undefined : item.owner);
    return selected && getRuleControl(rules, item.rule).enabled && !isRuleExcepted(rules, item.rule, item.field ?? undefined);
  });
  result.unknown = [...scopedUnknown];
  result.execution.push(...nativeRecords(inventory, { ...graph, unknown: scopedUnknown }, rulesForPath, selected, scope, config.model));
  if (operations.readCodeGraphGitignore) {
    const codeGraph = measure(codeGraphStage.id, () => checkCodeGraphSourceIndex(operations.readCodeGraphGitignore!,
      { root, rules: config.tooling.rules, selected: codeGraphSelected }));
    result.diagnostics.push(...codeGraph.diagnostics);
    result.errors.push(...codeGraph.errors);
    result.execution.push(...codeGraph.execution);
  }
  if (operations.runOwnerChecks) {
    try {
      const checks = measure("owner-checks", () => operations.runOwnerChecks!({ ...baseContext, analysisScope: scope }));
      result.diagnostics.push(...checks.diagnostics);
      result.errors.push(...checks.errors);
      result.unknown.push(...(checks.unknown ?? []));
      result.execution.push(...checks.execution);
      if (checks.styles) result.styles = checks.styles;
      if (checks.styleEvidence) result.styleEvidence = checks.styleEvidence;
    } catch (error) {
      result.errors.push({ stage: "owner-checks", code: "input-error", message: errorMessage(error) });
    }
  }
  if (operations.runPackagePorts && config.model.packages.some(({ policy }) => packagePortsEnabled(policy))) {
    try {
      const ports = measure("package-ports-and-adapters", () => operations.runPackagePorts!.call(operations, {
        root, config, projects, graph, selected, scope, inventory,
        resolverContext: baseContext.resolverContext, semanticPortTypes: baseContext.semanticPortTypes,
      }));
      result.portsAndAdapters = ports.graph;
      result.diagnostics.push(...ports.diagnostics);
      result.unknown.push(...ports.unknown);
      result.errors.push(...ports.errors);
      result.execution.push(...ports.execution);
    } catch (error) {
      result.errors.push({ stage: "package-ports-and-adapters", code: "input-error", message: errorMessage(error) });
    }
  }
  if (operations.createOperationCollector) {
    try {
      const contracts = measure("operation-contracts", () => checkOperationContracts(operations.createOperationCollector!,
        { root, config, projects, selected, scope, inventory }));
      result.diagnostics.push(...contracts.diagnostics);
      result.errors.push(...contracts.errors);
      result.unknown.push(...contracts.unknown);
      result.execution.push(...contracts.execution);
    } catch (error) {
      result.errors.push({ stage: "operation-contracts", code: "input-error", message: errorMessage(error) });
    }
  }
  return result;
}

export async function runExtensions(
  operations: Pick<WorkspaceOperations, "runExtensionChecks">,
  context: WorkspaceContext & { inventory?: WorkspaceInventory },
  measure: <T>(name: string, operation: () => T) => T,
  signal?: AbortSignal,
): Promise<ProviderOutput> {
  const result: ProviderOutput = { diagnostics: [], errors: [], execution: [] };
  if (typeof operations.runExtensionChecks === "function") {
    try {
      const extensionResult = await measure("extension-checks", () => operations.runExtensionChecks!.call(operations, {
        root: context.root, config: context.config, extension: context.extension, command: context.command,
        eslintArgs: context.eslintArgs, inventory: context.inventory, signal,
      }));
      result.diagnostics.push(...extensionResult.diagnostics);
      result.errors.push(...extensionResult.errors);
      result.execution.push(...extensionResult.execution);
    } catch (error) {
      result.errors.push({ stage: "extension-check", code: "provider-error", message: errorMessage(error) });
    }
  }
  return result;
}
