import type { ReferenceArchitecture } from "#src/features/architecture/domain/model.types.js";

type ExampleNode = ReferenceArchitecture["nodes"][number];
interface QueryPaths {
  operationLayout: string;
  apiLayout: string;
  portsAndAdapters: boolean;
  directories: {
    applicationPorts: ExampleNode;
    readUseCases: ExampleNode;
    writeUseCases: ExampleNode;
    api: ExampleNode;
    adapters: ExampleNode;
    cache: ExampleNode;
    composition: ExampleNode;
    ui: ExampleNode;
    dto: ExampleNode;
  };
  paths: {
    port: string;
    listUseCase: string;
    changeUseCase: string;
    listApi: string;
    changeApi: string;
    apiDto: string;
    adapter: string;
    cacheQueries: string;
    queryOptions: string;
    featureComponent: string;
  };
}

function requiredDirectory(reference: ReferenceArchitecture, nodeId: string, label: string) {
  const node = reference.nodes.find((entry) => entry.nodeId === nodeId && entry.kind === "directory");
  if (!node) throw new TypeError(`TanStack Query example needs resolved ${label} directory "${nodeId}".`);
  return node;
}

const filename = (directory: { path: string }, name: string) => `${directory.path}/_${name}.example.ts`;

/** Resolve stable TanStack Query example paths from the feature's architecture. */
export function resolveQueryExamplePaths(reference: ReferenceArchitecture): QueryPaths {
  const operationLayout = reference.decisionRecord.find((entry) => entry.id === "use-case-organization")?.value ?? "flat";
  if (!new Set(["flat", "read-write"]).has(operationLayout)) {
    throw new TypeError(`TanStack Query example does not support use-case organization "${operationLayout}".`);
  }
  const apiLayout = reference.decisionRecord.find((entry) => entry.id === "api-operations")?.value ?? "flat";
  if (!new Set(["flat", "read-write"]).has(apiLayout)) {
    throw new TypeError(`TanStack Query example does not support API operation layout "${apiLayout}".`);
  }
  const portsAndAdapters = reference.extensionRecord.some((entry) => entry.id === "ports-and-adapters" && entry.enabled);
  const adapterLayout = reference.decisionRecord.find((entry) => entry.id === "ports-and-adapters-layout")?.value ?? "flat";
  const directional = portsAndAdapters && adapterLayout === "directional";
  if (!new Set(["flat", "directional"]).has(adapterLayout)) {
    throw new TypeError(`TanStack Query example does not support ports-and-adapters layout "${adapterLayout}".`);
  }
  const readUseCases = requiredDirectory(reference,
    operationLayout === "read-write"
      ? "feature.use-case-organization.read-write.application-read"
      : "feature.use-case-organization.flat.application-use-cases",
    "read use-case");
  const writeUseCases = operationLayout === "read-write"
    ? requiredDirectory(reference, "feature.use-case-organization.read-write.application-write", "write use-case")
    : readUseCases;
  const ports = portsAndAdapters
    ? requiredDirectory(reference, directional ? "feature.ports-out-dir" : "feature.ports-dir", "application ports")
    : null;
  const applicationPorts = ports ?? readUseCases;
  const api = requiredDirectory(reference, "feature.backend-integration.infrastructure.api", "technical API");
  const cache = requiredDirectory(reference, "feature.server-cache.infrastructure.api.cache", "Query Core cache");
  const composition = requiredDirectory(reference, "feature.composition", "composition");
  const ui = requiredDirectory(reference, "feature.ui-components", "UI components");
  const adapters = portsAndAdapters
    ? requiredDirectory(reference, directional ? "feature.adapters-out-dir" : "feature.adapters-dir", "outbound adapters")
    : api;
  const portName = portsAndAdapters ? "orders-port.types" : "orders.types";
  const adapterName = portsAndAdapters ? "orders-api-adapter" : "orders-api";
  const apiRead = apiLayout === "read-write" ? `${api.path}/read` : api.path;
  const apiWrite = apiLayout === "read-write" ? `${api.path}/write` : api.path;
  const dto = reference.nodes.find((entry) => entry.nodeId === "feature.api-contracts.dto.api-dto" && entry.kind === "directory") ?? api;

  return {
    operationLayout,
    apiLayout,
    portsAndAdapters,
    directories: { applicationPorts, readUseCases, writeUseCases, api, adapters, cache, composition, ui, dto },
    paths: {
      port: filename(applicationPorts, portName),
      listUseCase: filename(readUseCases, "list-orders"),
      changeUseCase: filename(writeUseCases, "change-order-status"),
      listApi: filename({ path: apiRead }, "list-orders-api"),
      changeApi: filename({ path: apiWrite }, "change-order-status-api"),
      apiDto: filename(dto, "orders.types"),
      adapter: filename(adapters, adapterName),
      cacheQueries: filename(cache, "orders-queries"),
      queryOptions: filename(composition, "orders-query-options"),
      featureComponent: `${composition.path}/_orders-feature.example.tsx`,
    },
  };
}
