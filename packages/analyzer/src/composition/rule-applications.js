import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";
import { evaluatePolicyEffect, getPolicyEffectProjection } from "#src/domain/architecture/policy-contract.js";
import { getCorePolicyEffectTargetRootIds, packageCoreBoundaryRuleIds } from "#src/domain/architecture/core-boundary-contract.js";
import { composeRuleApplications } from "#src/domain/rules/rule-applications.js";
import { resolveArchitecturePolicyModel, validatePartialPolicyEffectRegistry } from "#src/composition/policy-effects.js";

export { compareRuleApplications } from "#src/domain/rules/rule-applications.js";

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
      if (targetSelector.role && !targetSelector.role.includes(node.role)) return false;
      // UI roles and state responsibilities are alternative refinements of a layer.
      const refinements = ["uiRole", "stateRole"].filter((role) => targetSelector[role]);
      if (refinements.length && !refinements.some((role) => targetSelector[role].includes(node[role]))) return false;
      return !spatial || evaluatePolicyEffect(effect, {
        reference: { profile: "feature-layered", version: 2, nodes: model.boundaries }, node,
      }).permission !== "out-of-scope";
    });
    const coreRoots = new Set(getCorePolicyEffectTargetRootIds(effect.definitionId));
    const targetNodes = coreRoots.size ? nodes.filter(({ nodeId }) => coreRoots.has(nodeId)) : nodes;
    return {
      ruleId: rule, scope: effect.scope, owner: effect.owner,
      target: { id: effect.definitionId, owner: effect.owner, module: effect.module, selector: targetSelector, paths: targetNodes.map(({ path }) => path).sort() },
      parameters: effect.parameters, conditions: effect.conditions,
      origins: [{ effectId: effect.definitionId, owner: effect.owner, inputs: effect.origins }],
      applicability: effect.applicability, unresolvedInputs: effect.unresolvedInputs,
    };
  }));
  const mapped = new Set(model.effects.flatMap((effect) => effect.checks.map(({ rule }) => rule)));
  for (const context of packageRoles) {
    for (const ruleId of packageCoreBoundaryRuleIds(context.role)) {
      sources.push({ ruleId, scope: "repository", owner: "repository",
        target: { id: `package:${context.packagePath}:${context.role}`, owner: context.owner, module: context.role,
          selector: { role: [context.role] }, paths: [context.path], excludedPaths: context.excludedPaths ?? [] },
        parameters: ["BOUNDARY-011", "BOUNDARY-012"].includes(ruleId) ? {} : { activation: context.role },
        conditions: [], origins: [{ kind: "package-policy", path: context.packagePath, layout: context.layout }],
        applicability: "applicable", unresolvedInputs: [] });
      if (!references.length) mapped.add(ruleId);
    }
  }
  for (const definition of definitions) {
    if (mapped.has(definition.code)) continue;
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
