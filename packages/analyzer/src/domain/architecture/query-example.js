function requiredDirectory(reference, nodeId, label) {
  const node = reference.nodes.find((entry) => entry.nodeId === nodeId && entry.kind === "directory");
  if (!node) throw new TypeError(`TanStack Query example needs resolved ${label} directory "${nodeId}".`);
  return node;
}

const filename = (directory, name) => `${directory.path}/_${name}.example.ts`;

/** Resolve stable TanStack Query example paths from the feature's architecture. */
export function resolveQueryExamplePaths(reference) {
  const operationLayout = reference.decisionRecord.find((entry) => entry.id === "use-case-organization")?.value ?? "flat";
  if (!new Set(["flat", "read-write"]).has(operationLayout)) {
    throw new TypeError(`TanStack Query example does not support use-case organization "${operationLayout}".`);
  }
  const apiLayout = reference.decisionRecord.find((entry) => entry.id === "api-operations")?.value ?? "flat";
  if (!new Set(["flat", "read-write"]).has(apiLayout)) {
    throw new TypeError(`TanStack Query example does not support API operation layout "${apiLayout}".`);
  }
  const portsAndAdapters = reference.extensionRecord.some((entry) => entry.id === "ports-and-adapters" && entry.enabled);
  const readUseCases = requiredDirectory(reference,
    operationLayout === "read-write"
      ? "feature.use-case-organization.read-write.application-read"
      : "feature.use-case-organization.flat.application-use-cases",
    "read use-case");
  const writeUseCases = operationLayout === "read-write"
    ? requiredDirectory(reference, "feature.use-case-organization.read-write.application-write", "write use-case")
    : readUseCases;
  const ports = portsAndAdapters ? requiredDirectory(reference, "feature.ports-dir", "application ports") : null;
  const applicationPorts = ports ?? readUseCases;
  const api = requiredDirectory(reference, "feature.backend-integration.infrastructure.api", "technical API");
  const cache = requiredDirectory(reference, "feature.server-cache.infrastructure.api.cache", "Query Core cache");
  const composition = requiredDirectory(reference, "feature.composition", "composition");
  const ui = requiredDirectory(reference, "feature.ui-components", "UI components");
  const adapters = portsAndAdapters ? requiredDirectory(reference, "feature.adapters-dir", "outbound adapters") : api;
  const apiRead = apiLayout === "read-write" ? `${api.path}/read` : api.path;
  const apiWrite = apiLayout === "read-write" ? `${api.path}/write` : api.path;
  const dto = reference.nodes.find((entry) => entry.nodeId === "feature.api-contracts.dto.api-dto" && entry.kind === "directory") ?? api;

  return {
    operationLayout,
    apiLayout,
    portsAndAdapters,
    directories: { applicationPorts, readUseCases, writeUseCases, api, adapters, cache, composition, ui, dto },
    paths: {
      port: filename(applicationPorts, "orders.types"),
      listUseCase: filename(readUseCases, "list-orders"),
      changeUseCase: filename(writeUseCases, "change-order-status"),
      listApi: filename({ path: apiRead }, "list-orders-api"),
      changeApi: filename({ path: apiWrite }, "change-order-status-api"),
      apiDto: filename(dto, "orders.types"),
      adapter: filename(adapters, "orders-api"),
      cacheQueries: filename(cache, "orders-queries"),
      queryOptions: filename(composition, "orders-query-options"),
      featureComponent: `${composition.path}/_orders-feature.example.tsx`,
    },
  };
}
