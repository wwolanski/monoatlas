import { elementSupportsOwner } from "#src/features/architecture/domain/architecture-elements.js";
import type { ArchitectureElement } from "#src/features/architecture/domain/architecture-elements.types.js";
import type { RepositoryModel } from "#src/features/architecture/domain/repository-model.types.js";

// A facet gives the evidence its own identity without changing the owner of the subject.
function requirementsFor(element: ArchitectureElement) {
  return (ruleId: string, kind: string) => ({ ruleId, kind, element });
}

const operationRequirement = requirementsFor("httpOperation");
const consumerRequirement = requirementsFor("apiConsumer");
const artifactRequirement = requirementsFor("generatedArtifact");
const environmentRequirement = requirementsFor("browserEnvironment");
const checks = {
  operationSchema: operationRequirement("API-008", "operation"),
  consumerVersion: consumerRequirement("API-009", "consumer"),
  artifactFingerprint: artifactRequirement("ARTIFACT-001", "artifact"),
  environmentExport: requirementsFor("browserExport")("ENV-001", "environment-export"),
  browserEnvironment: environmentRequirement("ENV-002", "browser-environment"),
  operationAccess: operationRequirement("AUTH-001", "operation-access"),
  operationAuthentication: operationRequirement("AUTH-002", "operation-authentication"),
};
const requirements = Object.values(checks);
export const systemRuleIds = Object.freeze(requirements.map(({ ruleId }) => ruleId));
export function systemRuleElement(id: string): ArchitectureElement | undefined {
  return requirements.find(({ ruleId }) => ruleId === id)?.element;
}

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
  const sources: ReturnType<typeof source>[] = [];
  function add(check: typeof requirements[number], id: string, owner: string, paths: (string | undefined)[], ownerKind = "application") {
    const profile = ownerKind === "package" ? "package" : model.applications.find((app) => app.id === owner)?.profile.id;
    if (profile && elementSupportsOwner(check.element, profile)) sources.push(source(check.ruleId, check.kind, id, owner, paths, ownerKind));
  }
  for (const [id, operation] of Object.entries(system.operations)) {
    add(checks.operationSchema, id, operation.owner, [operation.source]);
    if (system.authentication.applications[operation.owner]?.active) {
      add(checks.operationAccess, id, operation.owner, [operation.source]);
      const app = model.applications.find(({ id: appId }) => appId === operation.owner);
      if (["authenticated", "role-based"].includes(system.authentication.routes[id]?.access) &&
          app?.architecture && "fastify" in app.architecture && app.architecture.fastify?.options?.jwt) {
        add(checks.operationAuthentication, id, operation.owner, [operation.source]);
      }
    }
  }
  for (const [id, consumer] of Object.entries(system.consumers)) {
    const ownerKind = consumer.ownerKind === "package" ? "package" : "application";
    const owner = ownerKind === "application"
      ? model.applications.find(({ id: appId }) => appId === consumer.owner)
      : model.packages.find(({ id: packageId }) => packageId === consumer.owner);
    const contract = system.contracts[consumer.contract];
    const contractPackage = model.packages.find(({ id: packageId }) => packageId === contract?.owner);
    add(checks.consumerVersion, id, consumer.owner,
      [owner?.root, contractPackage?.root], ownerKind);
  }
  for (const [id, artifact] of Object.entries(system.artifacts)) {
    const ownerKind = artifact.owner.kind;
    const ownerId = artifact.owner.id;
    const ownerRoot = ownerKind === "application"
      ? model.applications.find(({ id: appId }) => appId === ownerId)?.root
      : model.packages.find(({ id: packageId }) => packageId === ownerId)?.root;
    add(checks.artifactFingerprint, id, ownerId,
      [artifact.path, ...artifact.sources, ownerRoot], ownerKind);
  }
  for (const [name, key] of Object.entries(system.environment.keys)) {
    for (const appId of key.classification === "secret" ? key.browserExports : []) {
      add(checks.environmentExport, name, appId, [applicationPath(model, appId)]);
    }
  }
  for (const app of model.applications) {
    add(checks.browserEnvironment, app.id, app.id, [app.root]);
  }
  return sources;
}
