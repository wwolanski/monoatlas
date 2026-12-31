import { isSourceLintExecutor } from "#src/features/architecture/contracts.js";
import type { ArchitecturePolicyModel, DecisionReferenceArchitecture } from "#src/features/architecture/index.js";
import {
  evaluatePolicyEffect, featurePublicEntryPaths, getCorePolicyEffectTargetRootIds,
  getPolicyEffectProjection, importBoundaryPolicyCatalog, isBackendPolicyEffect, vitestPolicyRuleIds,
  packageCoreBoundaryRuleIds, packageFeatureRuleIds, portAdapterOperationBoundaries,
} from "#src/features/architecture/index.js";
import { resolveArchitecturePolicyModel, validatePartialPolicyEffectRegistry } from "#src/features/architecture/policies.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import type { RuleDefinition, RuleRegistry, RuleSchema } from "#src/features/rules/domain/registry/model.types.js";
import { composeRuleApplications, readApplicationControls } from "#src/features/rules/domain/rule-applications.js";
import type { ApplicationSource, RuleApplicationModel } from "#src/features/rules/domain/rule-applications.types.js";

interface PackageRole {
  path: string;
  packagePath: string;
  owner: string;
  role: string;
  layout: string;
  excludedPaths?: readonly string[];
}
interface RuleResolution {
  references?: readonly object[];
  packageRoles?: readonly PackageRole[];
  rules?: Readonly<Record<string, unknown>>;
  registry?: RuleRegistry;
}

const vitestPolicyRuleIdSet = new Set<string>(vitestPolicyRuleIds);
const uiPolicyOptInRuleIds = new Set([
  "STYLE-007", "STYLE-008", "STYLE-009", "STYLE-010", "STYLE-011", "STYLE-012", "STYLE-013", "STYLE-014", "STYLE-015", "STYLE-016", "STYLE-017",
  "BOUNDARY-074", "BOUNDARY-075", "TYPESCRIPT-008",
]);

function ruleParameters(parametersSchema: RuleSchema, parameters: Readonly<Record<string, unknown>>) {
  if (parametersSchema.additionalProperties !== false) return parameters;
  const allowed = new Set(Object.keys(parametersSchema.properties ?? []));
  for (const candidate of parametersSchema.anyOf ?? []) {
    for (const key of Object.keys(candidate.properties ?? {})) allowed.add(key);
  }
  return Object.fromEntries(Object.entries(parameters).filter(([key]) => allowed.has(key)));
}

// A package role has one logical identity even when it spans several features.
function packageRoleTargets(contexts: readonly PackageRole[]) {
  const groups = new Map<string, { context: PackageRole; paths: Set<string>; excludedPaths: Set<string> }>();
  for (const context of contexts) {
    const key = JSON.stringify([context.packagePath, context.owner, context.role, context.layout]);
    const target = groups.get(key) ?? { context, paths: new Set<string>(), excludedPaths: new Set<string>() };
    groups.set(key, target);
    target.paths.add(context.path);
    for (const excluded of context.excludedPaths ?? []) target.excludedPaths.add(excluded);
  }
  return groups.values();
}

/** The architecture/rules join is browser safe and shared by analysis and inspection.
 */
export function resolveRuleApplications({ references = [], packageRoles = [], rules: controls = {}, registry = lintMessageRegistry }: RuleResolution = {}): RuleApplicationModel {
  const rules = readApplicationControls(controls);
  const optionsFor = (id: string) => {
    const control = rules[id];
    return typeof control === "object" ? control?.options : undefined;
  };
  const definitions: RuleDefinition[] = Object.values(registry).flatMap(category => Object.values(category));
  if (registry !== lintMessageRegistry) validatePartialPolicyEffectRegistry(registry);
  const model: Pick<ArchitecturePolicyModel, "effects" | "boundaries"> = resolveArchitecturePolicyModel({ references: references as readonly DecisionReferenceArchitecture[] });
  const owners = new Set(model.boundaries.map(({ owner }) => owner));
  const publicEntries: unknown = optionsFor("BOUNDARY-007")?.entrypoints;
  const entrypoints = Array.isArray(publicEntries) && publicEntries.every((value): value is string => typeof value === "string")
    ? publicEntries : undefined;
  const sources: ApplicationSource[] = model.effects.filter((effect) => effect.scope === "repository" || owners.has(effect.owner)).flatMap((effect) => effect.checks.map(({ rule }) => {
    const selectorRule = ["BOUNDARY-031", "PURITY-001", "PURITY-002"].includes(rule);
    const selectorModule = ["client-state", "ui-state", "global-state"].includes(effect.module);
    const selectorEffect = selectorRule && selectorModule;
    const transform = rule === "PLACEMENT-006" ? "mappers" : rule === "PLACEMENT-007" ? "formatters" : null;
    const stateViewRule = rule === "STATE-023" || rule === "STATE-024";
    const viewRule = stateViewRule || Boolean(transform);
    const targetSelector: Partial<Record<"role" | "stateRole" | "uiRole", readonly string[]>> = viewRule
      ? { role: ["ui"] } : selectorEffect ? { ...effect.targets, stateRole: ["selector"] } : effect.targets;
    const spatial = !viewRule && getPolicyEffectProjection(effect.definitionId).support === "spatial";
    const nodes = model.boundaries.filter((node) => {
      if (node.owner !== effect.owner && !(stateViewRule && effect.module === "global-state") ||
          selectorEffect && (node.stateRole !== "selector" || node.statePolicy?.module !== effect.module)) return false;
      if (targetSelector.role && !targetSelector.role.includes(node.role) &&
        !(targetSelector.role.includes("entrypoint") && (node.role === "public-api" || node.nodeId === "feature.public-entry"))) return false;
      // UI roles and state responsibilities are alternative refinements of a layer.
      const refinements = (["uiRole", "stateRole"] as const).filter((role) => targetSelector[role]);
      if (refinements.length && !refinements.some((role) => targetSelector[role]?.some(value => value === node[role]))) return false;
      if (!spatial) return true;
      const evaluation: { permission: string } = evaluatePolicyEffect(effect, {
        reference: { profile: "feature-layered", version: 2, nodes: model.boundaries }, node,
      });
      return evaluation.permission !== "out-of-scope";
    });
    const operations: Readonly<Record<string, string>> = portAdapterOperationBoundaries;
    const operationBoundary = operations[rule];
    const roots = new Set<string>(operationBoundary ? [operationBoundary] : getCorePolicyEffectTargetRootIds(effect.definitionId));
    const targetNodes = roots.size ? nodes.filter(({ nodeId }) => roots.has(nodeId)) : nodes;
    const targetPaths = rule === "API-012" ? model.boundaries
      .filter((node) => node.owner === effect.owner && node.role === "feature")
      .flatMap((node) => featurePublicEntryPaths(node.path, entrypoints))
      : targetNodes.map(({ path }) => path);
    const definition = definitions.find(({ code }) => code === rule);
    if (!definition) throw new TypeError(`Unknown activation rule ${rule}`);
    const sharedBackendRequirement = isBackendPolicyEffect(effect.definitionId);
    return {
      ruleId: rule, scope: effect.scope, owner: effect.owner,
      target: { id: sharedBackendRequirement ? `backend-requirement:${effect.owner}:${rule}` : effect.definitionId,
        owner: effect.owner, module: sharedBackendRequirement ? rule : effect.module, selector: targetSelector,
        paths: targetPaths.sort() },
      parameters: ruleParameters(definition.parametersSchema, effect.parameters),
      conditions: sharedBackendRequirement
        ? effect.conditions.filter(({ id }) => !["behavior-review", "cache-behavior-review"].includes(id))
        : effect.conditions,
      origins: [{ effectId: effect.definitionId, owner: effect.owner, inputs: effect.origins }],
      applicability: transform && effect.applicability === "applicable" && effect.parameters[transform] !== "directory"
        ? "out-of-scope" : effect.applicability,
      unresolvedInputs: effect.unresolvedInputs,
    };
  }));
  // An owner-scoped application is already mapped even when its condition is
  // false. A second registry fallback would turn a known change into an unknown.
  // Import-boundary checks also need a registry source when the policy effect
  // is inactive and has no target paths: path inspection resolves that source
  // against the actual file's import-policy scope.
  const policies: readonly { ruleId: string }[] = importBoundaryPolicyCatalog.policies;
  const importBoundaryRules = new Set(policies.map(({ ruleId }) => ruleId));
  const mapped = new Set(sources.filter(({ ruleId, applicability, target }) =>
    !importBoundaryRules.has(ruleId) || applicability !== "out-of-scope" || target.paths.length > 0).map(({ ruleId }) => ruleId));
  for (const { context, paths, excludedPaths } of packageRoleTargets(packageRoles)) {
    const roleRules: readonly string[] = packageCoreBoundaryRuleIds(context.role);
    for (const ruleId of roleRules) {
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
    if (mapped.has(definition.code) || definition.executors.some(isSourceLintExecutor)) continue;
    // Testing policy rules are activated only by a resolved v2 all-managed-
    // Vitest profile. A repository registry fallback must not make them appear
    // active or unknown for a v1 declaration.
    if (vitestPolicyRuleIdSet.has(definition.code)) continue;
    // UI presentation/style policies require explicit owner decisions. The
    // registry alone must not activate them for legacy architecture profiles.
    if (uiPolicyOptInRuleIds.has(definition.code)) continue;
    // Concrete operation declarations, package manifests and YAML documents have
    // file-specific targets. The registry alone never applies them to a client.
    if (packageFeatureRuleIds.includes(definition.code) || ["API-015", "TEST-037", "BOUNDARY-073"].includes(definition.code) || definition.executors.some(({ rule }) =>
      ["operation-contracts", "configuration-anchors", "extension-realization", "port-realization"].includes(rule))) continue;
    if (definition.executors.length && definition.executors.every((executor) => executor.rule === "server-architecture")) continue;
    const inputs = definition.configuration.inputs.filter(({ path }) => path === "architecture" || path.startsWith("architecture."));
    if (definition.configuration.architecture.status === "declared") inputs.push({ path: "architecture.profile", role: "activation", description: "A resolved architecture reference is required." });
    const options = definition.configuration.optionsSchema.properties ?? {};
    const parameters = { ...Object.fromEntries(Object.entries(options).filter(([, schema]) => Object.hasOwn(schema, "default")).map(([name, schema]) => [name, schema.default])), ...(optionsFor(definition.code) ?? {}) };
    sources.push({ ruleId: definition.code, scope: "repository", owner: "repository",
      target: { id: "repository", owner: "repository", module: "repository", paths: ["."] },
      parameters, conditions: [], origins: [{ kind: "registry", ruleId: definition.code }],
      applicability: inputs.length ? "unknown" : "applicable", unresolvedInputs: inputs });
  }
  return composeRuleApplications({ definitions, sources, rules });
}
