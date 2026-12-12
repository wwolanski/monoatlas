import { getRepositoryModelReference } from "#src/features/architecture/composition/repository-model.js";
import { authoredConfigurationPath, hasAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { declaredPackagePorts, packagePortReferences } from "#src/features/architecture/domain/package-ports.js";
import { getDeclaredPortAdapterRelations } from "#src/features/architecture/domain/port-adapter-relations.js";

/** Project declared graph facts through the same repository resolver used by inspection. */
export function getRepositoryDesignGraphs(config) {
  const model = getRepositoryModelReference(config);
  const declaredPath = (...keys) => `config.${(hasAuthoredArchitecture(config) ? authoredConfigurationPath(keys) : keys).join(".")}`;
  const packages = model.packages.map((pkg) => ({
    owner: pkg.owner,
    packageId: pkg.id,
    packageName: pkg.name,
    allowedDependencies: Array.isArray(pkg.policy?.allowedDependencies) ? pkg.policy.allowedDependencies : null,
    status: Array.isArray(pkg.policy?.allowedDependencies) ? "declared"
      : Object.hasOwn(pkg.policy ?? {}, "allowedDependencies") ? "unrestricted" : "unknown",
    provenance: declaredPath("packages", pkg.id, "policy", "allowedDependencies"),
  }));
  const packageGraphs = model.packages.flatMap((pkg) => packagePortReferences(pkg).map((reference) => {
    const { feature } = reference.repositoryScope;
    return { owner: pkg.owner, packageId: pkg.id, ...(feature ? { feature } : {}), graph: declaredPackagePorts(reference),
      provenance: declaredPath("packages", pkg.id, "policy", ...(feature ? ["features", feature] : []), "portsAndAdapters") };
  }));
  const unitGraphs = [];
  const serverDeclarations = [];
  for (const app of model.applications) {
    if (app.profile.id === "node-server") {
      for (const unit of app.units) serverDeclarations.push({
        owner: unit.owner,
        applicationId: app.id,
        unitId: unit.id,
        enabled: app.architecture.modules?.[unit.id]?.portsAndAdapters ?? false,
        provenance: declaredPath("applications", app.id, "architecture", "modules", unit.id, "portsAndAdapters"),
      });
      continue;
    }
    for (const reference of app.references ?? []) {
      const unit = app.units.find(({ id }) => reference.nodes.some((node) => node.owner === id));
      if (!unit) continue;
      const examples = (app.scaffolding?.selection?.examples ?? []).filter(({ owner }) => owner === unit.id);
      unitGraphs.push({ owner: unit.owner, applicationId: app.id, unitId: unit.id,
        graph: getDeclaredPortAdapterRelations(reference, { examples }),
        provenance: declaredPath("applications", app.id, "architecture", "features", unit.id) });
    }
  }

  const system = model.system;
  const apiNodes = [];
  const apiEdges = [];
  if (system) {
    for (const [id, contract] of Object.entries(system.contracts)) apiNodes.push({
      kind: "contract", id: `contract:${id}`, contractId: id,
      owner: model.packages.find(({ id: packageId }) => packageId === contract.owner)?.owner ?? null,
      publicEntry: contract.publicEntry, version: contract.version, schemas: contract.schemas,
      provenance: `config.system.contracts.${id}`,
    });
    for (const [id, operation] of Object.entries(system.operations)) {
      const nodeId = `operation:${id}`;
      apiNodes.push({ kind: "operation", id: nodeId, operationId: id,
        owner: model.applications.find(({ id: applicationId }) => applicationId === operation.owner)?.owner ?? null,
        method: operation.method, path: operation.path, source: operation.source, routeExport: operation.routeExport,
        contract: operation.contract, provenance: `config.system.operations.${id}` });
      apiEdges.push({ kind: "operation-contract", source: nodeId, target: `contract:${operation.contract.id}`,
        provenance: `config.system.operations.${id}.contract.id` });
    }
    for (const [id, consumer] of Object.entries(system.consumers)) {
      const nodeId = `consumer:${id}`;
      apiNodes.push({ kind: "consumer", id: nodeId, consumerId: id,
        owner: model.applications.find(({ id: applicationId }) => applicationId === consumer.owner)?.owner ?? null,
        contract: consumer.contract, publicEntry: consumer.publicEntry, version: consumer.version,
        provenance: `config.system.consumers.${id}` });
      apiEdges.push({ kind: "consumer-contract", source: nodeId, target: `contract:${consumer.contract}`,
        provenance: `config.system.consumers.${id}.contract` });
    }
  }

  return {
    apiVersion: "monoatlas.repository-design-graphs/v1",
    imports: { status: "not-run", edges: [], unknown: [], provenance: null },
    allowedDependencies: { status: packages.length ? "declared" : "unknown", declarations: packages },
    ports: { status: "not-run", unitGraphs, serverDeclarations, packageGraphs },
    api: { status: system ? "declared" : "not-applicable", nodes: apiNodes, edges: apiEdges,
      provenance: system ? "config.system" : null },
    execution: { status: "not-run" },
  };
}
