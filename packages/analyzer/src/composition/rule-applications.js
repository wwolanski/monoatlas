import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";
import { composeRuleApplications } from "#src/domain/rules/rule-applications.js";
import { resolveArchitecturePolicyModel } from "#src/composition/policy-effects.js";

export { compareRuleApplications } from "#src/domain/rules/rule-applications.js";

/** The architecture/rules join is browser safe and shared by analysis and inspection. */
export function resolveRuleApplications({ references = [], rules = {}, registry = lintMessageRegistry } = {}) {
  const definitions = Object.values(registry).flatMap(Object.values);
  const model = resolveArchitecturePolicyModel({ references });
  const owners = new Set(model.boundaries.map(({ owner }) => owner));
  const sources = model.effects.filter((effect) => effect.scope === "repository" || owners.has(effect.owner)).flatMap((effect) => effect.checks.map(({ rule }) => {
    const selectorRule = ["BOUNDARY-031", "PURITY-001", "PURITY-002"].includes(rule);
    const targetSelector = selectorRule ? { ...effect.targets, stateRole: ["selector"] } : effect.targets;
    const nodes = model.boundaries.filter((node) => (!selectorRule || node.stateRole === "selector" && node.statePolicy?.module === effect.module) && node.owner === effect.owner && Object.entries(targetSelector).every(([role, values]) => values.includes(node[role])));
    return {
      ruleId: rule, scope: effect.scope, owner: effect.owner,
      target: { id: effect.definitionId, owner: effect.owner, module: effect.module, selector: targetSelector, paths: nodes.map(({ path }) => path).sort() },
      parameters: effect.parameters, conditions: effect.conditions,
      origins: [{ effectId: effect.definitionId, owner: effect.owner, inputs: effect.origins }],
      applicability: effect.applicability, unresolvedInputs: effect.unresolvedInputs,
    };
  }));
  const mapped = new Set(model.effects.flatMap((effect) => effect.checks.map(({ rule }) => rule)));
  for (const definition of definitions) {
    if (mapped.has(definition.code)) continue;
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
