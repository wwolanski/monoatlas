import type { RepositoryModel, RepositoryOwner, ResolvedRepositoryApplication } from "#src/features/architecture/index.js";
import { serverRuleApplications } from "#src/features/architecture/index.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import type { RuleDefinition, RuleRegistry } from "#src/features/rules/domain/registry/model.js";
import type { ApplicationSource, RuleApplication } from "#src/features/rules/domain/rule-applications.js";
import { composeRuleApplications, readApplicationControls } from "#src/features/rules/domain/rule-applications.js";

interface Route { method: string; url: string }
interface ServerEntry {
  ruleId: string;
  repositoryScope: { kind: "business-unit"; applicationId: string; unitId: string } | { kind: "application"; applicationId: string };
  repositoryOwner: RepositoryOwner;
  paths: readonly string[];
  activation: string;
  affects?: readonly string[];
  module?: string;
  filePresence?: boolean;
  parameters?: Record<string, unknown> & { routes?: Route[] };
}
interface ServerGroup extends Omit<ServerEntry, "paths" | "affects"> {
  paths: Set<string>;
  affects: Set<string>;
  activations: Set<string>;
  unitId: string | null;
  routeKey: string | null;
}
type ServerApplication = RuleApplication & Pick<ServerEntry, "paths" | "activation" | "repositoryOwner" | "repositoryScope" | "filePresence"> & {
  module: string;
  affects: string[];
};
const serverEntries: (app: ResolvedRepositoryApplication) => readonly ServerEntry[] = serverRuleApplications;
const registry: RuleRegistry = lintMessageRegistry;
const definitions: RuleDefinition[] = Object.values(registry).flatMap(category => Object.values(category));
const routeScopedHttpRules = new Set(["HTTP-002", "HTTP-003", "HTTP-004", "HTTP-005", "HTTP-006"]);

function routeIdentity(route: Route) {
  return JSON.stringify([route.method, route.url]);
}

/** Resolve the stable application identity shared by server inspection and check evidence. */
export function composeServerRuleApplications(model: RepositoryModel, app: ResolvedRepositoryApplication): ServerApplication[] {
  const entries = serverEntries(app);
  const groups = new Map<string, ServerGroup>();
  for (const entry of entries) {
    const unitId = entry.repositoryScope.kind === "business-unit" ? entry.repositoryScope.unitId : null;
    const route = routeScopedHttpRules.has(entry.ruleId) && entry.parameters?.routes?.length === 1
      ? entry.parameters.routes[0] : null;
    const routeKey = route ? routeIdentity(route) : null;
    const key = JSON.stringify([entry.ruleId, unitId, routeKey]);
    const group: ServerGroup = groups.get(key) ?? {
      ...entry,
      parameters: entry.parameters ? structuredClone(entry.parameters) : undefined,
      paths: new Set(),
      affects: new Set(),
      activations: new Set(),
      unitId,
      routeKey,
    };
    groups.set(key, group);
    if (entry.parameters?.routes && group.parameters) group.parameters.routes = [...new Map(
      [...(group.parameters.routes ?? []), ...entry.parameters.routes].map((item) => [routeIdentity(item), item])).values()];
    for (const targetPath of entry.paths) group.paths.add(targetPath);
    for (const role of entry.affects ?? (Object.hasOwn(app.roles, entry.activation) ? [entry.activation] : Object.keys(app.roles))) group.affects.add(role);
    group.activations.add(entry.activation);
  }
  const entriesByTarget = new Map<string, ServerGroup>();
  const sources = [...groups.values()].map((entry): ApplicationSource => {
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
  const rules = { ...readApplicationControls(model.tooling.rules), ...readApplicationControls(app.rules) };
  const applications = composeRuleApplications({ definitions, sources, rules }).applications;
  return applications.map((application) => {
    const entry = entriesByTarget.get(application.target.id);
    if (!entry) throw new TypeError(`Missing server target ${application.target.id}`);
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
