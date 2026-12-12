import { serverRuleApplications } from "#src/features/architecture/domain/server-boundary-contract.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { composeRuleApplications } from "#src/features/rules/domain/rule-applications.js";

const definitions = Object.values(lintMessageRegistry).flatMap(Object.values);
const routeScopedHttpRules = new Set(["HTTP-002", "HTTP-003", "HTTP-004", "HTTP-005", "HTTP-006"]);

function routeIdentity(route) {
  return JSON.stringify([route.method, route.url]);
}

/** Resolve the stable application identity shared by server inspection and check evidence. */
export function composeServerRuleApplications(model, app) {
  const entries = serverRuleApplications(app);
  const groups = new Map();
  for (const entry of entries) {
    const unitId = entry.repositoryScope.kind === "business-unit" ? entry.repositoryScope.unitId : null;
    const route = routeScopedHttpRules.has(entry.ruleId) && entry.parameters?.routes?.length === 1
      ? entry.parameters.routes[0] : null;
    const routeKey = route ? routeIdentity(route) : null;
    const key = JSON.stringify([entry.ruleId, unitId, routeKey]);
    if (!groups.has(key)) groups.set(key, {
      ...entry,
      parameters: entry.parameters ? structuredClone(entry.parameters) : undefined,
      paths: new Set(),
      affects: new Set(),
      activations: new Set(),
      unitId,
      routeKey,
    });
    const group = groups.get(key);
    if (entry.parameters?.routes && group.parameters) group.parameters.routes = [...new Map(
      [...(group.parameters.routes ?? []), ...entry.parameters.routes].map((item) => [routeIdentity(item), item])).values()];
    for (const targetPath of entry.paths) group.paths.add(targetPath);
    for (const role of entry.affects ?? (Object.hasOwn(app.roles, entry.activation) ? [entry.activation] : Object.keys(app.roles))) group.affects.add(role);
    group.activations.add(entry.activation);
  }
  const entriesByTarget = new Map();
  const sources = [...groups.values()].map((entry) => {
    const ruleId = entry.ruleId;
    const parameters = entry.parameters ?? (ruleId === "BOUNDARY-039" ? { contract: "ports-and-adapters" }
      : ["BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-037", "BOUNDARY-038"].includes(ruleId)
        ? { activation: entry.activation }
        : ["BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042", "BOUNDARY-063", "API-006", "STRUCTURE-009", "STRUCTURE-010"].includes(ruleId)
          ? { activation: "ports-and-adapters" }
          : entry.activation === "directional" || /^BOUNDARY-0(?:4[7-9]|5[0-8])$/.test(ruleId) ? { activation: entry.activation } : {});
    const scope = entry.repositoryScope.kind === "business-unit" ? "feature" : "repository";
    const owner = entry.unitId ?? "repository";
    const targetIdentity = entry.routeKey ? `:route:${entry.routeKey}` : "";
    const target = { id: `server:${app.id}:${entry.unitId ?? "application"}:${ruleId}${targetIdentity}`, owner: app.id, paths: [...entry.paths].sort() };
    entriesByTarget.set(target.id, entry);
    return {
      ruleId, scope, owner, applicability: "applicable", parameters,
      target,
      origins: [...entry.activations].map((activation) => ({ kind: "server-architecture", applicationId: app.id,
        ...(entry.unitId ? { unitId: entry.unitId } : {}), activation, module: entry.module ?? "server-architecture",
        ...(entry.routeKey ? { route: entry.routeKey } : {}) })),
    };
  });
  const rules = { ...model.tooling.rules, ...app.rules };
  const applications = composeRuleApplications({ definitions, sources, rules }).applications;
  return applications.map((application) => {
    const entry = entriesByTarget.get(application.target.id);
    return {
      ...application,
      id: `${app.id}:${application.id}`,
      paths: application.target.paths,
      activation: entry.activation,
      module: entry.module ?? "server-architecture",
      affects: [...entry.affects].sort(),
      ...(entry.filePresence ? { filePresence: true } : {}),
      repositoryOwner: entry.repositoryOwner,
      repositoryScope: entry.repositoryScope,
    };
  });
}
