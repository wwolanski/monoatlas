import { resolveArchitecturePolicyModel, validatePartialPolicyEffectRegistry } from "#src/features/architecture/composition/policy-effects.js";
import { isBackendPolicyEffect } from "#src/features/architecture/domain/backend-policy-contract.js";
import { getCorePolicyEffectTargetRootIds, packageCoreBoundaryRuleIds } from "#src/features/architecture/domain/core-boundary-contract.js";
import { featurePublicEntryPaths } from "#src/features/architecture/domain/feature-public-entrypoints.js";
import { importBoundaryPolicyCatalog } from "#src/features/architecture/domain/import-boundary-policies.js";
import { evaluatePolicyEffect, getPolicyEffectProjection } from "#src/features/architecture/domain/policy-contract.js";
import { portAdapterOperationBoundaries } from "#src/features/architecture/domain/port-adapter-operation-contracts.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { composeRuleApplications } from "#src/features/rules/domain/rule-applications.js";

function ruleParameters(parametersSchema, parameters) {
  if (parametersSchema.additionalProperties !== false) return parameters;
  const allowed = new Set(Object.keys(parametersSchema.properties ?? []));
  for (const candidate of parametersSchema.anyOf ?? []) {
    for (const key of Object.keys(candidate.properties ?? {})) allowed.add(key);
  }
  return Object.fromEntries(Object.entries(parameters).filter(([key]) => allowed.has(key)));
}

// A package role has one logical identity even when it spans several features.
function packageRoleTargets(contexts) {
  const groups = new Map();
  for (const context of contexts) {
    const key = JSON.stringify([context.packagePath, context.owner, context.role, context.layout]);
    if (!groups.has(key)) groups.set(key, { context, paths: new Set(), excludedPaths: new Set() });
    const target = groups.get(key);
    target.paths.add(context.path);
    for (const excluded of context.excludedPaths ?? []) target.excludedPaths.add(excluded);
  }
  return groups.values();
}

/** The architecture/rules join is browser safe and shared by analysis and inspection. */
export function resolveRuleApplications({ references = [], packageRoles = [], rules = {}, registry = lintMessageRegistry } = {}) {
  const definitions = Object.values(registry).flatMap(Object.values);
  if (registry !== lintMessageRegistry) validatePartialPolicyEffectRegistry(registry);
  const model = resolveArchitecturePolicyModel({ references });
  const owners = new Set(model.boundaries.map(({ owner }) => owner));
  const sources = model.effects.filter((effect) => effect.scope === "repository" || owners.has(effect.owner)).flatMap((effect) => effect.checks.map(({ rule }) => {
    const selectorRule = ["BOUNDARY-031", "PURITY-001", "PURITY-002"].includes(rule);
    const selectorModule = ["client-state", "ui-state", "global-state"].includes(effect.module);
    const selectorEffect = selectorRule && selectorModule;
    const targetSelector = selectorEffect ? { ...effect.targets, stateRole: ["selector"] } : effect.targets;
    const spatial = getPolicyEffectProjection(effect.definitionId).support === "spatial";
    const nodes = model.boundaries.filter((node) => {
      if (node.owner !== effect.owner || selectorEffect && (node.stateRole !== "selector" || node.statePolicy?.module !== effect.module)) return false;
      if (targetSelector.role && !targetSelector.role.includes(node.role) &&
        !(targetSelector.role.includes("entrypoint") && (node.role === "public-api" || node.nodeId === "feature.public-entry"))) return false;
      // UI roles and state responsibilities are alternative refinements of a layer.
      const refinements = ["uiRole", "stateRole"].filter((role) => targetSelector[role]);
      if (refinements.length && !refinements.some((role) => targetSelector[role].includes(node[role]))) return false;
      return !spatial || evaluatePolicyEffect(effect, {
        reference: { profile: "feature-layered", version: 2, nodes: model.boundaries }, node,
      }).permission !== "out-of-scope";
    });
    const operationBoundary = portAdapterOperationBoundaries[rule];
    const roots = new Set(operationBoundary ? [operationBoundary] : getCorePolicyEffectTargetRootIds(effect.definitionId));
    const targetNodes = roots.size ? nodes.filter(({ nodeId }) => roots.has(nodeId)) : nodes;
    const targetPaths = rule === "API-012" ? model.boundaries
      .filter((node) => node.owner === effect.owner && node.role === "feature")
      .flatMap((node) => featurePublicEntryPaths(node.path, rules["BOUNDARY-007"]?.options?.entrypoints))
      : targetNodes.map(({ path }) => path);
    const sharedBackendRequirement = isBackendPolicyEffect(effect.definitionId);
    return {
      ruleId: rule, scope: effect.scope, owner: effect.owner,
      target: { id: sharedBackendRequirement ? `backend-requirement:${effect.owner}:${rule}` : effect.definitionId,
        owner: effect.owner, module: sharedBackendRequirement ? rule : effect.module, selector: targetSelector,
        paths: targetPaths.sort() },
      parameters: ruleParameters(definitions.find(({ code }) => code === rule).parametersSchema, effect.parameters),
      conditions: sharedBackendRequirement
        ? effect.conditions.filter(({ id }) => !["behavior-review", "cache-behavior-review"].includes(id))
        : effect.conditions,
      origins: [{ effectId: effect.definitionId, owner: effect.owner, inputs: effect.origins }],
      applicability: effect.applicability, unresolvedInputs: effect.unresolvedInputs,
    };
  }));
  // An owner-scoped application is already mapped even when its condition is
  // false. A second registry fallback would turn a known change into an unknown.
  // Import-boundary checks also need a registry source when the policy effect
  // is inactive and has no target paths: path inspection resolves that source
  // against the actual file's import-policy scope.
  const importBoundaryRules = new Set(importBoundaryPolicyCatalog.policies.map(({ ruleId }) => ruleId));
  const mapped = new Set(sources.filter(({ ruleId, applicability, target }) =>
    !importBoundaryRules.has(ruleId) || applicability !== "out-of-scope" || target.paths.length > 0).map(({ ruleId }) => ruleId));
  for (const { context, paths, excludedPaths } of packageRoleTargets(packageRoles)) {
    for (const ruleId of packageCoreBoundaryRuleIds(context.role)) {
      sources.push({ ruleId, scope: "repository", owner: "repository",
        target: { id: `package:${context.packagePath}:${context.role}`, owner: context.owner, module: context.role,
          selector: { role: [context.role] }, paths: [...paths].sort(), excludedPaths: [...excludedPaths].sort() },
        parameters: ["BOUNDARY-011", "BOUNDARY-012"].includes(ruleId) ? {} : { activation: context.role },
        conditions: [], origins: [{ kind: "package-policy", path: context.packagePath, layout: context.layout }],
        applicability: "applicable", unresolvedInputs: [] });
      if (!references.length) mapped.add(ruleId);
    }
  }
  for (const definition of definitions) {
    if (mapped.has(definition.code)) continue;
    // Concrete operation declarations, package manifests and YAML documents have
    // file-specific targets. The registry alone never applies them to a client.
    if (["API-015", "TEST-037"].includes(definition.code) || definition.executors.some(({ rule }) =>
      rule === "operation-contracts" || rule === "configuration-anchors")) continue;
    if (definition.executors.length && definition.executors.every((executor) => executor.rule === "server-architecture")) continue;
    const inputs = definition.configuration.inputs.filter(({ path }) => path === "architecture" || path.startsWith("architecture."));
    if (definition.configuration.architecture.status === "declared") inputs.push({ path: "architecture.profile", role: "activation", description: "A resolved architecture reference is required." });
    const options = definition.configuration.optionsSchema.properties ?? {};
    const parameters = { ...Object.fromEntries(Object.entries(options).filter(([, schema]) => Object.hasOwn(schema, "default")).map(([name, schema]) => [name, schema.default])), ...(rules[definition.code]?.options ?? {}) };
    sources.push({ ruleId: definition.code, scope: "repository", owner: "repository",
      target: { id: "repository", owner: "repository", module: "repository", paths: ["."] },
      parameters, conditions: [], origins: [{ kind: "registry", ruleId: definition.code }],
      applicability: inputs.length ? "unknown" : "applicable", unresolvedInputs: inputs });
  }
  return composeRuleApplications({ definitions, sources, rules });
}
