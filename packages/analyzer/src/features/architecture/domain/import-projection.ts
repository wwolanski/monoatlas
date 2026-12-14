import { evaluateExplicitPortDependencyEffect } from "#src/features/architecture/domain/explicit-port-contract.js";
import { evaluateFeatureImportPolicy } from "#src/features/architecture/domain/feature-import-policy.js";
import type {
  ArchitectureImportContext, ArchitectureImportExplicitPortPolicy, ArchitectureImportPortAdapterPolicy,
  ArchitectureImportTarget, ArchitectureImportModel, ArchitectureImportProjection,
} from "#src/features/architecture/domain/import-boundaries.types.js";
import { createImportBoundaryEvaluator } from "#src/features/architecture/domain/import-boundary-policies.js";
import {
  directionalPortAdapterDependencyIds, directionalPortAdapterRules, evaluatePortAdapterEffect,
} from "#src/features/architecture/domain/port-adapter-contract.js";
import { modelDependencyForbidden } from "#src/features/architecture/domain/ui-model-contract.js";

type Evaluation = Omit<ArchitectureImportTarget, "path">;
type Group = { contexts: Map<string, ArchitectureImportContext> };

const unique = (values: readonly string[]) => [...new Set(values)];
const limitations = [
  "Architectural import directions; rule configuration, exceptions and execution are not evaluated.",
  "Conditional targets require checking imported symbols, type/value imports, re-exports or state contracts.",
  "Workspace package exports, external dependencies, assets and test source ownership require additional context.",
];

const portAdapterRuleIds: Record<string, string> = Object.freeze({
  "port-application-dependencies": "BOUNDARY-040",
  "technical-application-dependencies": "BOUNDARY-041",
  "adapter-privacy": "BOUNDARY-042",
  ...Object.fromEntries(directionalPortAdapterDependencyIds.map((id) => [id, directionalPortAdapterRules[id as keyof typeof directionalPortAdapterRules]])),
});

function evaluatePair(
  from: ArchitectureImportContext, to: ArchitectureImportContext, targetPath: string,
  evaluate: ReturnType<typeof createImportBoundaryEvaluator>,
  explicitPortPolicy: ArchitectureImportExplicitPortPolicy | null,
  portAdapterPolicy: ArchitectureImportPortAdapterPolicy | null,
): Evaluation {
  const structural = evaluate({ from, to, profile: true, dependencyKind: "import" });
  const feature = evaluateFeatureImportPolicy({ sourceOwner: from.owner, targetOwner: to.owner,
    sourcePublicApi: from.publicApi, targetPublicApi: to.publicApi });
  const explicitPort = explicitPortPolicy ? evaluateExplicitPortDependencyEffect(explicitPortPolicy.effect, {
    reference: explicitPortPolicy.reference,
    node: explicitPortPolicy.node,
    facts: { targetPath: to.explicitPortBoundary ?? targetPath },
  }) : null;
  const explicitPortForbidden = explicitPort?.permission === "forbidden"
    ? [{ ruleId: "BOUNDARY-039", description: explicitPort.reason }] : [];
  const explicitPortConditional = explicitPort?.permission === "conditional"
    ? ["BOUNDARY-039"] : [];
  const portAdapterResults = portAdapterPolicy ? Object.values(portAdapterPolicy.effects)
    .filter((effect) => Object.hasOwn(portAdapterRuleIds, effect.definitionId))
    .map((effect) => {
      const sourceNode = portAdapterPolicy.reference.nodes.find((node) => node.owner === from.owner && node.nodeId === from.nodeId) ?? {
        owner: from.owner, role: from.role!, nodeId: from.nodeId, module: from.module,
        responsibility: from.responsibility, path: from.boundaryPath!,
      };
      return { effect, evaluation: evaluatePortAdapterEffect(effect, {
        reference: portAdapterPolicy.reference,
        node: sourceNode,
        path: from.boundaryPath ?? sourceNode.path,
        facts: { targetPath: to.boundaryPath ?? targetPath },
      }) };
    }) : [];
  const portAdapterForbidden = portAdapterResults.filter(({ evaluation }) => evaluation.permission === "forbidden")
    .map(({ effect, evaluation }) => ({ ruleId: portAdapterRuleIds[effect.definitionId], description: evaluation.reason }));
  const portAdapterConditional = portAdapterResults.filter(({ evaluation }) => ["conditional", "unknown"].includes(evaluation.permission))
    .map(({ effect }) => portAdapterRuleIds[effect.definitionId]);
  const forbidden = [...structural, ...feature, ...explicitPortForbidden, ...portAdapterForbidden];
  if (forbidden.length) return { status: "forbidden", ruleIds: unique(forbidden.map((policy) => policy.ruleId)),
    reasons: unique(forbidden.map((policy) => policy.description)) };
  const exports = from.publicApi ? evaluate({ from, to, profile: true, dependencyKind: "export" }) : [];
  const modelRestricted = modelDependencyForbidden(from, to) ||
    ["model", "mapper", "formatter"].includes(from.uiRole ?? "") && ["shared-transport", "app-composition"].includes(to.type);
  const formatterMapper = from.uiRole === "formatter" && to.uiRole === "mapper";
  const sourceResponsibility = from.statePolicy?.responsibility;
  const targetResponsibility = to.statePolicy?.responsibility;
  const stateRules = [
    ...(modelRestricted ? ["BOUNDARY-033"] : []),
    ...(formatterMapper ? ["BOUNDARY-034"] : []),
    ...(["store", "action"].includes(sourceResponsibility ?? "") ? ["STATE-001", "STATE-003", "BOUNDARY-027"] : []),
    ...(sourceResponsibility === "workflow" ? ["STATE-001", "STATE-003", "BOUNDARY-032"] : []),
    ...(sourceResponsibility === "runtime" ? ["STATE-001", "STATE-005", "BOUNDARY-028", "BOUNDARY-029", "BOUNDARY-030"] : []),
    ...(sourceResponsibility === "binding" ? ["STATE-002", "STATE-004", "STATE-006"] : []),
    ...(from.statePolicy?.responsibility === "selector" ? ["BOUNDARY-031"] : []),
    ...(from.statePolicy?.module === "global-state" && sourceResponsibility === "store" ? ["BOUNDARY-026"] : []),
    ...(targetResponsibility === "binding" && ["store", "action", "workflow"].includes(sourceResponsibility ?? "") ? ["BOUNDARY-032"] : []),
    ...(to.statePolicy?.module === "global-state" && targetResponsibility === "store" ? ["BOUNDARY-026"] : []),
    ...(from.statePolicy || to.statePolicy ? ["STATE-006", "STATE-007", "STATE-008"] : []),
  ];
  if (stateRules.length || exports.length || explicitPortConditional.length || portAdapterConditional.length) return { status: "conditional",
    ruleIds: unique([...exports.map((policy) => policy.ruleId), ...stateRules, ...explicitPortConditional, ...portAdapterConditional]),
    reasons: unique([...exports.map((policy) => policy.description), ...portAdapterResults.filter(({ evaluation }) => ["conditional", "unknown"].includes(evaluation.permission)).map(({ evaluation }) => evaluation.reason), ...(modelRestricted ? ["Presentation helpers may import these contracts as types only; runtime values violate their responsibility."] : []), ...(from.statePolicy || to.statePolicy
      ? ["State imports depend on the selected owner and responsibility, imported symbols and type/value usage."] : [])]) };
  return { status: "allowed", ruleIds: [], reasons: ["Permitted by the resolved architectural import direction policies."] };
}

function summarize(results: readonly Evaluation[]): Evaluation {
  const statuses = new Set(results.map((result) => result.status));
  const status = statuses.has("partial") || statuses.size > 1 && statuses.has("forbidden") ? "partial"
    : statuses.has("conditional") ? "conditional" : results[0].status;
  return { status, ruleIds: unique(results.flatMap((result) => result.ruleIds)).sort(),
    reasons: unique([...(status === "partial" ? ["This folder combines source or target boundaries with different import permissions."] : []),
      ...results.flatMap((result) => result.reasons)]) };
}

function semanticContext(context: ArchitectureImportContext) {
  const rest = Object.fromEntries(Object.entries(context)
    .filter(([key]) => key !== "boundaryPath" && key !== "explicitPortBoundary"));
  return { ...rest, owner: context.owner === "repository" ? "repository" : "feature" };
}

function groupSources(contexts: readonly ArchitectureImportContext[]) {
  const groups = new Map<string, Group>();
  for (const context of contexts) {
    const key = JSON.stringify(semanticContext(context));
    if (!groups.has(key)) groups.set(key, { contexts: new Map() });
    groups.get(key)!.contexts.set(context.owner, context);
  }
  return [...groups.values()];
}

// Rules depend on architectural context and owner relationships, not feature
// names. At most one same-owner and one other-owner representative is needed
// per semantic group, even for a source containing hundreds of features.
function sourceRepresentatives(group: Group, targetOwner: string) {
  const representatives = [];
  const sameOwner = group.contexts.get(targetOwner);
  if (sameOwner) representatives.push(sameOwner);
  const otherOwner = [...group.contexts].find(([owner]) => owner !== targetOwner)?.[1];
  if (otherOwner) representatives.push(otherOwner);
  return representatives;
}

/** Project potential imports for one source folder; this is not a lint result. */
export function getArchitectureImportProjection(model: ArchitectureImportModel, sourcePath: string): ArchitectureImportProjection {
  if (model?.apiVersion !== "monoatlas.import-model/v1") throw new TypeError("Expected monoatlas.import-model/v1.");
  const source = model.nodes.find((node) => node.path === sourcePath);
  const available = model.sources.includes(sourcePath) && Boolean(source?.sourceContexts.length);
  const evaluate = createImportBoundaryEvaluator({ version: 1, policies: model.policies });
  const cache = new Map<string, Evaluation>();
  const targetCache = new Map<string, Evaluation>();
  const sources = groupSources(available ? source!.sourceContexts : []);
  const evaluateTarget = (to: ArchitectureImportContext, targetPath: string) => {
    const targetKey = JSON.stringify([to, targetPath]);
    if (!targetCache.has(targetKey)) {
      const results = sources.flatMap((group) => sourceRepresentatives(group, to.owner).map((from) => {
        const explicitPortPolicy = from.role === "infrastructure" ? model.explicitPortPolicies?.[from.owner] ?? null : null;
        const portAdapterPolicy = model.portAdapterPolicies?.[from.owner] ?? null;
        const pairKey = JSON.stringify([semanticContext(from), semanticContext(to), from.owner === to.owner,
          from.role === "infrastructure" && from.owner === to.owner ? from.owner : null, targetPath]);
        if (!cache.has(pairKey)) cache.set(pairKey, evaluatePair(from, to, targetPath, evaluate, explicitPortPolicy, portAdapterPolicy));
        return cache.get(pairKey)!;
      }));
      targetCache.set(targetKey, summarize(results));
    }
    return targetCache.get(targetKey)!;
  };
  const targets = model.nodes.map<ArchitectureImportTarget>((node) => {
    if (!available || node.targetContexts.length === 0) return { path: node.path, status: "unavailable", ruleIds: [],
      reasons: ["No module import boundary is available for this entry in the current projection."] };
    const results = node.targetContexts.map((to) => evaluateTarget(to, node.path));
    return { path: node.path, ...summarize(results) };
  });
  return { apiVersion: "monoatlas.import-projection/v1", sourcePath, available, targets, limitations: [...limitations] };
}
