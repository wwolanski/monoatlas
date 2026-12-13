import { catalog } from "#src/features/architecture/domain/catalog-data.js";
import { resolvePortableIntegrations } from "#src/features/architecture/domain/library-integrations.js";
import { portableScopeNodes, portableScopes } from "#src/features/architecture/domain/portable-architecture.js";
import type { PortableScope } from "#src/features/architecture/domain/portable-architecture.types.js";
import type { RepositoryModel, RepositoryRuleApplication, RepositoryScope } from "#src/features/architecture/domain/repository-model.types.js";
import { resolveRuleApplications } from "#src/features/rules/applications.js";
import { composeRuleApplications, executorProducer, inspectedElement, lintMessageRegistry } from "#src/features/rules/index.js";

type Source = Parameters<typeof composeRuleApplications>[0]["sources"][number];
type Owner = { pkg?: RepositoryModel["packages"][number]; application?: RepositoryModel["applications"][number] };
const definitions = Object.values(lintMessageRegistry).flatMap((category) => Object.values(category));
const registrations = new Map(definitions.map((definition) => [definition.code, definition.executors]));
const policyRules = (id: string) => catalog.policies[id].checks.flatMap((check) => check.rules);

function selectedSources(scope: PortableScope, server: boolean): Source[] {
  const { reference, portable, root, layers } = scope;
  if (!reference || !portable) return [];
  const sources: Source[] = [];
  const profile = server ? "node-server" : "package";
  function add(ruleId: string, module: string, path: string, parameters = {}, unresolved?: string) {
    if (!registrations.get(ruleId)?.some((executor) => executorProducer(ruleId, executor, profile))) return;
    sources.push({ ruleId, scope: "repository", owner: "repository", applicability: unresolved ? "unknown" : "applicable", unresolvedInputs: unresolved ? [unresolved] : [], parameters,
      target: { id: module, owner: scope.name, paths: [path], module },
      origins: [{ kind: "extension", id: module, owner: scope.name, decisions: portable?.decisions }] });
  }
  function declaredPath(ruleId: string, path: string, role: string) {
    sources.push({ ruleId, scope: "repository", owner: "repository", applicability: "applicable",
      target: { id: `${role}:${path}`, owner: scope.name, paths: [path] },
      origins: [{ kind: "declared-path", id: role, owner: scope.name, path }] });
  }
  if (layers.assets) declaredPath("PLACEMENT-003", layers.assets, "assets");
  for (const node of portableScopeNodes(scope)) {
    if (!node.open && !node.allowFiles && node.kind === "directory") declaredPath("STRUCTURE-006", node.path, node.role);
  }
  for (const integration of resolvePortableIntegrations(scope)) {
    for (const rule of integration.checks.usage) {
      // State subscriptions have parameterized effects, resolved below.
      if (registrations.get(rule)?.some(({ rule: name, provider }) => name.startsWith("monoatlas-xstate/") ||
          provider === "@tanstack/eslint-plugin-query")) add(rule, integration.module, root);
    }
  }
  if (portable.extensions.react) {
    for (const rule of policyRules("ui-ownership")) if (registrations.get(rule)?.some(({ provider }) => provider === "eslint-plugin-react-hooks")) add(rule, "react", layers.ui ?? root);
  }
  if (portable.extensions.ui && layers.ui) {
    for (const rule of policyRules("style-ownership")) {
      add(rule, "ui", root, { activation: "ui", ...(rule === "STYLE-001" ? { organization: null } : {}) });
    }
  }
  const enabled = portable.extensions;
  if (layers.domain && (enabled["workflow-state"] || enabled["client-state"] || enabled["ui-state"])) {
    for (const role of ["domain", "shared"]) {
      if (!layers[role]) continue;
      add("BOUNDARY-014", role, layers[role]);
      if (enabled["client-state"]) add("BOUNDARY-015", role, layers[role]);
    }
  }
  if (enabled["workflow-state"]) {
    const engine = portable.decisions["workflow-engine"];
    const definitionsRoot = reference.nodes.find((node) => node.stateRole === "workflow")?.path ?? root;
    add("BOUNDARY-027", "workflow-state", definitionsRoot, { engine });
    add("BOUNDARY-032", "workflow-state", definitionsRoot, { engine, mode: "direct" });
    if (!layers.application) {
      add("STATE-001", "workflow-state", root, { engine });
      add("STATE-005", "workflow-state", root, { engine });
      add("BOUNDARY-028", "workflow-state", root, { engine }, "Source roots do not declare a separate runtime owner.");
    }
  }
  if (!layers.application) return sources;
  // Reuse the same effects and parameter schemas as clients. Do not copy
  // blueprint fallbacks, host policies, or rules with no portable target.
  for (const application of resolveRuleApplications({ references: [reference] }).applications) {
    const { target, ruleId } = application;
    if (application.scope !== "feature" || !target.paths.length || application.applicability !== "applicable") continue;
    if (!target.module || !Object.hasOwn(enabled, target.module) || !enabled[target.module as keyof typeof enabled]) continue;
    const eligible = registrations.get(ruleId)?.some((executor) => {
      if (!executor.rule.startsWith("local/") || !executorProducer(ruleId, executor, profile)) return false;
      if (!enabled.react && (executor.rule === "local/ui-hook-placement" || executor.file?.endsWith("/ui-local-state.js"))) return false;
      const element = inspectedElement(ruleId, executor);
      return element === "workflowModule" || element === "browserModule" && (enabled.react || target.module !== "workflow-state");
    });
    if (!eligible) continue;
    sources.push(application);
  }
  return sources;
}

/** Give identical choices in different workspaces distinct application IDs.
 * Import selection is checked even when an owner has selected no library. */
export function portableRuleApplications(model: RepositoryModel, owner: Owner): RepositoryRuleApplication[] {
  const { pkg, application } = owner;
  const entry = pkg ?? application;
  if (!entry || pkg && !pkg.policy.enabled || application && application.profile.id !== "node-server") return [];
  const root = application?.paths.source ?? entry.root;
  const rules = { ...model.tooling.rules as object, ...application?.rules } as Parameters<typeof composeRuleApplications>[0]["rules"];
  const sources: Source[] = [{ ruleId: "BOUNDARY-024", scope: "repository", owner: "repository", applicability: "applicable",
    target: { id: "library-selection", owner: entry.id, paths: [root] }, origins: [{ kind: "library-selection", owner: entry.id }] }];
  const compose = (inputs: Source[], repositoryScope: RepositoryScope, path: string) =>
    composeRuleApplications({ definitions, sources: inputs, rules }).applications.map((item) => ({
      ...item, id: JSON.stringify([entry.workspaceId, path, item.id]), repositoryScope,
      repositoryOwner: application?.units.find((unit) => unit.path === path)?.owner ?? entry.owner,
    }));
  const result = compose(sources, pkg ? { kind: "package", packageId: pkg.id } : { kind: "application", applicationId: entry.id }, root);
  for (const scope of portableScopes(owner)) {
    if (!scope.portable || !scope.reference) continue;
    const inputs = selectedSources(scope, Boolean(application));
    if (resolvePortableIntegrations(scope).length) {
      inputs.push({ ruleId: "BOUNDARY-025", scope: "repository", owner: "repository",
        applicability: scope.layers.application ? "applicable" : "unknown",
        unresolvedInputs: scope.layers.application ? [] : ["Source roots do not declare import roles."],
        target: { id: "library-role", owner: scope.name, paths: [scope.root] },
        origins: [{ kind: "library-selection", owner: scope.name, decisions: scope.portable.decisions }] });
    }
    const identity: RepositoryScope = pkg
      ? { kind: "package", packageId: pkg.id, ...(pkg.policy.features ? { feature: scope.name } : {}) }
      : { kind: "business-unit", applicationId: entry.id, unitId: scope.name };
    result.push(...compose(inputs, identity, scope.root));
  }
  return result;
}
