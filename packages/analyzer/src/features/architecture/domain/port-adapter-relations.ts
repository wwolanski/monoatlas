import type { PortAdapterGraph, PortAdapterRelation } from "#src/features/architecture/domain/import-boundaries.types.js";
import { resolveInjectedOperationExamplePaths } from "#src/features/architecture/domain/injected-operation-example.js";
import type { ReferenceArchitecture } from "#src/features/architecture/domain/model.types.js";
import type { PackagePortReference } from "#src/features/architecture/domain/package-ports.types.js";
import { resolveQueryExamplePaths } from "#src/features/architecture/domain/query-example.js";
import type { SeedSelection } from "#src/features/architecture/domain/seed-model.types.js";
import { getSeedExampleAvailability } from "#src/features/architecture/domain/seed-selection.js";

type MutablePortAdapterGraph = Omit<PortAdapterGraph, "boundaries" | "symbols" | "relations" | "bindings" | "adapterPoints" | "unknown"> & {
  boundaries: PortAdapterGraph["boundaries"][number][];
  symbols: PortAdapterGraph["symbols"][number][];
  relations: PortAdapterRelation[];
  bindings: NonNullable<PortAdapterGraph["bindings"]>[number][];
  adapterPoints: PortAdapterGraph["adapterPoints"][number][];
  unknown: PortAdapterGraph["unknown"][number][];
};

const boundaryResponsibilities: Readonly<Record<string, string>> = {
  "feature.ports-dir": "outbound-port",
  "feature.ports-in-dir": "inbound-port",
  "feature.ports-out-dir": "outbound-port",
  "feature.adapters-dir": "outbound-adapter",
  "feature.adapters-in-dir": "inbound-adapter",
  "feature.adapters-out-dir": "outbound-adapter",
  "feature.storage-dir": "technical-integration",
  "feature.backend-integration.infrastructure.api": "technical-integration",
  "transport.shared-http": "transport",
  "feature.http-client.feature.infrastructure-http": "transport",
  "feature.composition": "composition",
};

/** A declaration is architectural intent, never execution or proof of implementation. */
export function createPortAdapterGraph({ status = "not-run", ...data }: Partial<Omit<PortAdapterGraph, "apiVersion" | "status">> & { status?: PortAdapterGraph["status"] } = {}): MutablePortAdapterGraph {
  return { apiVersion: "monoatlas.ports-and-adapters/v1", status,
    boundaries: (data.boundaries ?? []) as MutablePortAdapterGraph["boundaries"],
    symbols: (data.symbols ?? []) as MutablePortAdapterGraph["symbols"],
    relations: (data.relations ?? []) as MutablePortAdapterGraph["relations"],
    bindings: (data.bindings ?? []) as MutablePortAdapterGraph["bindings"],
    adapterPoints: (data.adapterPoints ?? []) as MutablePortAdapterGraph["adapterPoints"],
    unknown: (data.unknown ?? []) as MutablePortAdapterGraph["unknown"],
  };
}

/** Browser-safe relations for explicitly selected examples; no consumer source is read. */
export function getDeclaredPortAdapterRelations(reference: ReferenceArchitecture | PackagePortReference, { examples = [] }: { examples?: SeedSelection["examples"] } = {}): PortAdapterGraph {
  const graph = createPortAdapterGraph();
  if (!reference?.nodes) return graph;
  graph.boundaries = reference.nodes.filter((node) => node.kind === "directory" && boundaryResponsibilities[node.nodeId])
    .map((node) => ({ owner: node.owner, nodeId: node.nodeId, path: node.path, role: node.role,
      responsibility: boundaryResponsibilities[node.nodeId],
      ...(["feature.ports-in-dir", "feature.adapters-in-dir"].includes(node.nodeId) ? { direction: "in" } :
        ["feature.ports-out-dir", "feature.adapters-out-dir"].includes(node.nodeId) ? { direction: "out" } : {}),
      provenance: node.provenance ?? [] }));
  if (reference.profile === "package") return graph;
  const owner = reference.nodes.find((node) => node.role === "feature")?.owner;
  if (!owner) return graph;
  const selected = (id: string) => examples.some((example) => example.id === id && example.owner === owner) &&
    getSeedExampleAvailability(id, reference).available;
  const symbol = (file: string, name: string, responsibility: string | readonly string[], symbolOwner = owner) => {
    const directionalBoundary = reference.nodes.find((node) => node.owner === symbolOwner &&
      ["feature.ports-in-dir", "feature.ports-out-dir", "feature.adapters-in-dir", "feature.adapters-out-dir"]
        .includes(node.nodeId) && (file === node.path || file.startsWith(`${node.path}/`)));
    const direction: "in" | "out" | null = directionalBoundary?.nodeId.endsWith("-in-dir") ? "in" :
      directionalBoundary?.nodeId.endsWith("-out-dir") ? "out" : null;
    const resolvedResponsibility = direction && typeof responsibility === "string" && /^(inbound|outbound)-(port|adapter)$/.test(responsibility)
      ? `${direction === "in" ? "inbound" : "outbound"}-${responsibility.endsWith("port") ? "port" : "adapter"}`
      : responsibility;
    const responsibilities = typeof resolvedResponsibility === "string" ? [resolvedResponsibility] : resolvedResponsibility;
    const entry = { id: `${symbolOwner}::${file}#${name}`, owner: symbolOwner, file, name,
      responsibilities,
      ...(direction ? { direction } : {}),
      location: { file }, provenance: "example-declaration" as const };
    graph.symbols.push(entry);
    return entry.id;
  };
  const relation = (kind: PortAdapterRelation["kind"], source: string, target: string, file: string) => graph.relations.push({ kind, source, target,
    location: { file }, provenance: "example-declaration", recognition: "declared" });
  if (selected("injected-operation")) {
    const { paths, transport, httpTransportExportName } = resolveInjectedOperationExamplePaths(reference);
    const port = symbol(paths.contract, "OperationPort", "outbound-port");
    const useCase = symbol(paths.useCase, "runInjectedOperation", "application-entry");
    const adapter = symbol(paths.adapter, "createInMemoryOperationAdapter", "outbound-adapter");
    const composition = symbol(paths.composition, "runInMemoryInjectedOperation", "composition");
    relation("declaration", port, port, paths.contract);
    relation("use", useCase, port, paths.useCase);
    relation("implementation", adapter, port, paths.adapter);
    relation("composition", composition, adapter, paths.composition);
    relation("composition", composition, useCase, paths.composition);
    if (paths.httpAdapter && paths.httpTransport && transport && httpTransportExportName) {
      symbol(paths.httpTransport, httpTransportExportName, "transport", transport.owner ?? owner);
      const httpAdapter = symbol(paths.httpAdapter, "createHttpOperationAdapter", "outbound-adapter");
      const httpComposition = symbol(paths.composition, "runHttpInjectedOperation", "composition");
      relation("implementation", httpAdapter, port, paths.httpAdapter);
      relation("composition", httpComposition, httpAdapter, paths.composition);
      relation("composition", httpComposition, useCase, paths.composition);
    }
  }
  if (selected("tanstack-query-orders")) {
    const { paths } = resolveQueryExamplePaths(reference);
    const port = symbol(paths.port, "OrdersPort", "outbound-port");
    const adapter = symbol(paths.adapter, "ordersApi", "outbound-adapter");
    const list = symbol(paths.listUseCase, "listOrders", "application-entry");
    const change = symbol(paths.changeUseCase, "changeOrderStatus", "application-entry");
    const query = symbol(paths.queryOptions, "ordersQueryOptions", "composition");
    const binding = symbol(paths.featureComponent, "OrdersFeature", ["inbound-adapter", "composition"]);
    symbol(paths.cacheQueries, "ordersQueryKey", "cache");
    symbol(paths.listApi, "listOrdersFromApi", "technical-integration");
    symbol(paths.changeApi, "changeOrderStatusInApi", "technical-integration");
    relation("declaration", port, port, paths.port);
    relation("implementation", adapter, port, paths.adapter);
    relation("use", list, port, paths.listUseCase);
    relation("use", change, port, paths.changeUseCase);
    relation("composition", query, adapter, paths.queryOptions);
    relation("composition", query, list, paths.queryOptions);
    relation("binding", binding, change, paths.featureComponent);
    relation("composition", binding, adapter, paths.featureComponent);
  }
  return graph;
}
