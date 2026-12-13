import type { RepositoryModel } from "#src/features/architecture/domain/repository-model.js";

export const systemRuleIds = Object.freeze([
  "API-008", "API-009", "ARTIFACT-001", "ENV-001", "ENV-002", "AUTH-001", "AUTH-002",
]);

const applicationPath = (model: RepositoryModel, id: string) => model.applications.find((app) => app.id === id)?.root;

function source(ruleId: string, kind: string, id: string, owner: string, paths: (string | undefined)[], ownerKind = "application") {
  const appScoped = ownerKind === "application";
  return {
    ruleId,
    scope: appScoped ? "feature" : "repository",
    owner: appScoped ? owner : "repository",
    applicability: "applicable",
    target: { id: `system:${kind}:${id}`, owner, module: "system", paths: paths.filter((path): path is string => Boolean(path)) },
    origins: [{ kind: `system-${kind}`, id }],
  } as const;
}

/** Build requirement applications only from the explicit system declaration. */
export function systemRuleApplicationSources(model: RepositoryModel): ReturnType<typeof source>[] {
  const system = model.system;
  if (!system) return [];
  const sources = [];
  for (const [id, operation] of Object.entries(system.operations)) {
    sources.push(source("API-008", "operation", id, operation.owner, [operation.source]));
    if (model.applications.find(({ id: appId }) => appId === operation.owner)?.profile.id === "node-server" &&
        system.authentication.applications[operation.owner]?.active) {
      sources.push(source("AUTH-001", "operation-access", id, operation.owner, [operation.source]));
      const app = model.applications.find(({ id: appId }) => appId === operation.owner);
      if (["authenticated", "role-based"].includes(system.authentication.routes[id]?.access) &&
          app?.architecture && "fastify" in app.architecture && app.architecture.fastify?.options?.jwt) {
        sources.push(source("AUTH-002", "operation-authentication", id, operation.owner, [operation.source]));
      }
    }
  }
  for (const [id, consumer] of Object.entries(system.consumers)) {
    const owner = model.applications.find(({ id: appId }) => appId === consumer.owner);
    const contract = system.contracts[consumer.contract];
    const contractPackage = model.packages.find(({ id: packageId }) => packageId === contract?.owner);
    sources.push(source("API-009", "consumer", id, consumer.owner,
      [owner?.root, contractPackage?.root]));
  }
  for (const [id, artifact] of Object.entries(system.artifacts)) {
    const ownerKind = artifact.owner.kind;
    const ownerId = artifact.owner.id;
    const ownerRoot = ownerKind === "application"
      ? model.applications.find(({ id: appId }) => appId === ownerId)?.root
      : model.packages.find(({ id: packageId }) => packageId === ownerId)?.root;
    sources.push(source("ARTIFACT-001", "artifact", id, ownerId,
      [artifact.path, ...artifact.sources, ownerRoot], ownerKind));
  }
  for (const [name, key] of Object.entries(system.environment.keys)) {
    for (const appId of key.classification === "secret" ? key.browserExports : []) {
      sources.push(source("ENV-001", "environment-export", name, appId, [applicationPath(model, appId)]));
    }
  }
  for (const app of model.applications.filter(({ profile }) => profile.id === "react-client")) {
    sources.push(source("ENV-002", "browser-environment", app.id, app.id, [app.root]));
  }
  return sources;
}
