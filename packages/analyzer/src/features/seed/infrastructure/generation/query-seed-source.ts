import type { ArchitectureSeedEntry, ReferenceArchitecture, ResolvedLibraryIntegration } from "#src/features/architecture/index.js";
import { resolveQueryExamplePaths } from "#src/features/architecture/index.js";
import type { Example, SeedNode, SourceEntry, ClientDesign, RuntimeContribution } from "#src/features/seed/domain/generation/generation-model.types.js";
import { renderSeedImportBlock } from "#src/features/seed/domain/generation/seed-import-order.js";
import { createQuerySeedTooling } from "#src/features/seed/infrastructure/generation/query-seed-tooling.js";
import { exampleFilename, exampleNodeId, exampleSourceMetadata, starterSourceMetadata } from "#src/features/seed/infrastructure/generation/seed-source-metadata.js";

interface QueryFeature {
  owner: string;
  bindingPath: string;
  entryPath: string;
  apiPath: string;
  cachePath: string;
  cacheQueriesPath: string;
  componentPath: string;
  listUseCasePath: string;
  changeUseCasePath: string;
  transportPath: string | null;
  eventMode: boolean;
}

const quote = JSON.stringify;

const decisionValue = (reference: ReferenceArchitecture, id: string) => reference.decisionRecord.find((record) => record.id === id)?.value;

function createQuerySeedContext(design: ClientDesign, sourceEntries: readonly SourceEntry[]) {
  const entries = new Map(sourceEntries.map((entry) => [entry.path, entry]));
  const output: SourceEntry[] = [];
  const features: QueryFeature[] = [];
  const bindings: NonNullable<RuntimeContribution["bindings"]>[number][] = [];
  const setupInitializers: { owner: string; entryPath: string }[] = [];
  const transportPaths = new Map<string, string>();
  const state: { activeExample: Example | null } = { activeExample: null };
  const alias = (name: string) => {
    if (!name.startsWith(`${design.paths.source}/`)) {
      throw new TypeError("react-vite requires query integration paths inside paths.source.");
    }
    return `@/${name.slice(design.paths.source.length + 1).replace(/\.tsx?$/, ".js")}`;
  };
  const getNode = (reference: ReferenceArchitecture, id: string) => {
    const node = reference.nodes.find((entry) => entry.nodeId === id);
    if (!node || (node.kind === "file" && !entries.has(node.path))) {
      throw new TypeError(`TanStack Query needs seed node "${id}". Include it in the seed selection to initialize the selected integration.`);
    }
    return node;
  };
  const add = (node: SeedNode, filename: string, content: string, metadata: Partial<ArchitectureSeedEntry> & { example?: Example | null } = {}) => {
    const isBase = metadata.contentKind === "base";
    const example = Object.hasOwn(metadata, "example") ? metadata.example : state.activeExample;
    const sourceFilename = example && !isBase ? exampleFilename(filename) : filename;
    const name = metadata.path ?? `${node.path}/${sourceFilename}`;
    const entryMetadata = { ...metadata };
    delete entryMetadata.path;
    const previous = entries.get(name);
    const canReplace = previous && ((isBase && previous.contentKind === "base") ||
      (example && !isBase && previous.exampleSet === example.id));
    if (previous && !canReplace) throw new TypeError(`TanStack Query runtime file conflicts with a selected seed file: ${name}.`);
    const templateId = metadata.templateId ?? "seed.runtime.tanstack-query";
    const entry: SourceEntry = { ...node, path: name, kind: "file", technical: false, content,
      nodeId: previous?.nodeId ?? (example && !isBase ? exampleNodeId(node.nodeId, example.id, filename) : `${node.nodeId}.seed-query-${filename.replaceAll(/[/.]/g, "-")}`),
      ...(example && !isBase ? exampleSourceMetadata(example) :
        isBase ? { contentKind: "base", required: true, presence: "required", reason: metadata.reason! } : starterSourceMetadata()),
      ...(entryMetadata.provenance ? { provenance: entryMetadata.provenance } : {}),
      templateId, templateVersion: 1, open: false, allowFiles: false };
    output.push(entry);
    entries.set(name, entry);
    return name;
  };
  const operationDirectory = (reference: ReferenceArchitecture, id: string) => {
    const node = reference.nodes.find((entry) => entry.nodeId === id && entry.kind === "directory" && entry.role === "application");
    if (!node) throw new TypeError(`TanStack Query needs the resolved application directory "${id}".`);
    return node;
  };

  return { entries, output, features, bindings, setupInitializers, transportPaths, state, alias, getNode, add, operationDirectory };
}
type QuerySeedContext = ReturnType<typeof createQuerySeedContext>;
type QueryExamplePaths = ReturnType<typeof resolveQueryExamplePaths>;

function renderOrderApplication({ context, domain, contractDirectory, readOperation, writeOperation, reference, resolvedExample, invalidation }: {
  context: QuerySeedContext; domain: SeedNode; contractDirectory: SeedNode; readOperation: SeedNode; writeOperation: SeedNode;
  reference: ReferenceArchitecture; resolvedExample: QueryExamplePaths; invalidation: string;
}) {
  const { add, alias, getNode } = context;
    const model = add(domain, "order.types.ts", `export type OrderStatus = "pending" | "ready";

export interface Order {
  readonly id: string;
  readonly item: string;
  readonly status: OrderStatus;
}
`);
    const orderRules = add(domain, "order.ts", `import type { OrderStatus } from ${quote(alias(model))};

export function nextOrderStatus(status: OrderStatus): OrderStatus {
  return status === "pending" ? "ready" : "pending";
}
`);
    const port = add(contractDirectory, "orders.types.ts", `import type { Order, OrderStatus } from ${quote(alias(model))};

export interface OrdersPort {
  list(signal?: AbortSignal): Promise<Order[]>;
  changeStatus(id: string, status: OrderStatus): Promise<Order>;
}
`, { path: resolvedExample.paths.port });
    const listUseCase = add(readOperation, "list-orders.ts", `import type { OrdersPort } from ${quote(alias(port))};

export function listOrders(orders: OrdersPort, signal?: AbortSignal): ReturnType<OrdersPort["list"]> {
  return orders.list(signal);
}
`, { path: resolvedExample.paths.listUseCase });
    const eventMode = invalidation === "events";
    const events = eventMode ? add(getNode(reference, "feature.cache-invalidation.events.application-events"), "order-events.types.ts",
      `export interface OrderStatusChangedEvent {
  readonly type: "order.status-changed";
  readonly orderId: string;
}

export type OrderEventListener = (event: OrderStatusChangedEvent) => Promise<void>;

export interface OrderEventPublisher {
  publish(event: OrderStatusChangedEvent): Promise<void>;
}

export interface OrderEventSubscriber {
  subscribe(listener: OrderEventListener): () => void;
}
`) : null;
    const eventParameter = events ? ", events: OrderEventPublisher" : "";
    const eventPublish = events
      ? `\n  await events.publish({ type: "order.status-changed", orderId: order.id });`
      : "";
    const changeImports = renderSeedImportBlock([[alias(orderRules), `import { nextOrderStatus } from ${quote(alias(orderRules))};`]], [
      [alias(model), `import type { Order } from ${quote(alias(model))};`],
      [alias(port), `import type { OrdersPort } from ${quote(alias(port))};`],
      ...(events ? [[alias(events), `import type { OrderEventPublisher } from ${quote(alias(events))};`]] : []),
    ]);
    const changeUseCase = add(writeOperation, "change-order-status.ts", `${changeImports}

export async function changeOrderStatus(orders: OrdersPort, order: Order${eventParameter}): Promise<Order> {
  const updated = await orders.changeStatus(order.id, nextOrderStatus(order.status));${eventPublish}
  return updated;
}
`, { path: resolvedExample.paths.changeUseCase });

    return { model, port, listUseCase, changeUseCase, eventMode, events };
}

function renderOrdersApi({ context, contracts, reference, model, port, feature, api, apiLayout, transportClient, portsAndAdapters, adapters, resolvedExample }: {
  context: QuerySeedContext; contracts: string; reference: ReferenceArchitecture; model: string; port: string; feature: SeedNode; api: SeedNode;
  apiLayout: string; transportClient: string; portsAndAdapters: boolean; adapters: SeedNode; resolvedExample: QueryExamplePaths;
}) {
  const { add, alias, getNode } = context;
    let dtoTypes = null;
    let dtoMapper = null;
    if (contracts === "dto") {
      const dtoDirectory = getNode(reference, "feature.api-contracts.dto.api-dto");
      const mapperDirectory = getNode(reference, "feature.api-contracts.dto.api-mappers");
      dtoTypes = add(dtoDirectory, "orders.types.ts", `export interface OrderDto {
  readonly id: string;
  readonly item: string;
  readonly status: "pending" | "ready";
}

`, { path: resolvedExample.paths.apiDto });
      const mapperImports = renderSeedImportBlock([], [
        [alias(model), `import type { Order } from ${quote(alias(model))};`],
        [alias(dtoTypes), `import type { OrderDto } from ${quote(alias(dtoTypes))};`],
      ]);
      dtoMapper = add(mapperDirectory, "orders.mapper.ts", `${mapperImports}

export function toOrder(dto: OrderDto): Order {
  return { id: dto.id, item: dto.item, status: dto.status };
}
`);
    }

    const readOperationDirectory = apiLayout === "read-write" ? "read/" : "";
    const writeOperationDirectory = apiLayout === "read-write" ? "write/" : "";
    const ordersEndpoint = `/demo-api/${feature.owner}/orders`;
    const readImports = renderSeedImportBlock([
      [alias(transportClient), `import { fetchJson } from ${quote(alias(transportClient))};`],
    ], dtoTypes ? [[alias(dtoTypes), `import type { OrderDto } from ${quote(alias(dtoTypes))};`]] : []);
    const readDeclarations = dtoTypes ? "" : `interface OrderDto { readonly id: string; readonly item: string; readonly status: "pending" | "ready"; }`;
    const writeImports = renderSeedImportBlock([
      [alias(transportClient), `import { fetchJson } from ${quote(alias(transportClient))};`],
    ], [
      ...(dtoTypes ? [[alias(dtoTypes), `import type { OrderDto } from ${quote(alias(dtoTypes))};`]] : []),
    ]);
    const writeDeclarations = dtoTypes ? `interface ChangeOrderStatusDto { readonly status: "pending" | "ready"; }` : `interface OrderDto { readonly id: string; readonly item: string; readonly status: "pending" | "ready"; }
interface ChangeOrderStatusDto { readonly status: "pending" | "ready"; }`;
    const readApi = add(api, `${readOperationDirectory}list-orders-api.ts`, `${readImports}

${readDeclarations}${readDeclarations ? "\n\n" : ""}export async function listOrdersFromApi(signal?: AbortSignal): Promise<OrderDto[]> {
  const orders = await fetchJson<OrderDto[]>(${quote(ordersEndpoint)}, { signal });
  return orders;
}
`, { path: resolvedExample.paths.listApi });
    const writeApi = add(api, `${writeOperationDirectory}change-order-status-api.ts`, `${writeImports}

${writeDeclarations}${writeDeclarations ? "\n\n" : ""}export async function changeOrderStatusInApi(id: string, status: "pending" | "ready"): Promise<OrderDto> {
  const order = await fetchJson<OrderDto>(${quote(`${ordersEndpoint}/`)} + encodeURIComponent(id), {
    method: "PATCH", body: JSON.stringify({ status } satisfies ChangeOrderStatusDto),
  });
  return order;
}
`, { path: resolvedExample.paths.changeApi });
    const adapterContents = `${renderSeedImportBlock([
      [alias(readApi), `import { listOrdersFromApi } from ${quote(alias(readApi))};`],
      [alias(writeApi), `import { changeOrderStatusInApi } from ${quote(alias(writeApi))};`],
      ...(dtoMapper ? [[alias(dtoMapper), `import { toOrder } from ${quote(alias(dtoMapper))};`]] : []),
    ], [
      [alias(port), `import type { OrdersPort } from ${quote(alias(port))};`],
      [alias(model), `import type { Order } from ${quote(alias(model))};`],
      ...(dtoTypes ? [[alias(dtoTypes), `import type { OrderDto } from ${quote(alias(dtoTypes))};`]] : []),
    ])}

const toOrderValue = (dto: ${dtoTypes ? "OrderDto" : "{ readonly id: string; readonly item: string; readonly status: \"pending\" | \"ready\" }"}): Order => ${dtoMapper ? "toOrder(dto)" : "({ id: dto.id, item: dto.item, status: dto.status })"};

export const ordersApi: OrdersPort = {
  async list(signal) { return (await listOrdersFromApi(signal)).map(toOrderValue); },
  async changeStatus(id, status) { return toOrderValue(await changeOrderStatusInApi(id, status)); },
};
`;
    const apiGateway = add(portsAndAdapters ? adapters : api, "orders-api.ts", adapterContents,
      { path: resolvedExample.paths.adapter });

    return apiGateway;
}

function renderOrderEventWiring(context: QuerySeedContext, reference: ReferenceArchitecture, events: string | null, invalidateFile: string) {
  const { getNode, add, alias } = context;
    let eventWire = null;
    if (events) {
      const compositionCache = getNode(reference, "feature.cache-invalidation.events.composition-cache");
      const invalidationAdapter = getNode(reference, "feature.cache-invalidation.events.cache-invalidation");
      const bus = add(compositionCache, "order-event-bus.ts", `import type { OrderEventListener, OrderEventPublisher, OrderEventSubscriber, OrderStatusChangedEvent } from ${quote(alias(events))};

export function createOrderEventBus(): OrderEventPublisher & OrderEventSubscriber {
  const listeners = new Set<OrderEventListener>();
  return {
    async publish(event: OrderStatusChangedEvent): Promise<void> {
      await Promise.all([...listeners].map((listener) => listener(event)));
    },
    subscribe(listener: OrderEventListener): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
`);
      const adapter = add(invalidationAdapter, "invalidate-orders-on-event.ts", `${renderSeedImportBlock([
        [alias(invalidateFile), `import { invalidateOrders } from ${quote(alias(invalidateFile))};`],
      ], [
        [alias(events), `import type { OrderEventListener, OrderEventSubscriber, OrderStatusChangedEvent } from ${quote(alias(events))};`],
        ["@tanstack/query-core", `import type { QueryClient } from "@tanstack/query-core";`],
      ])}

export function connectOrderCacheInvalidation(events: OrderEventSubscriber, queryClient: Pick<QueryClient, "invalidateQueries">): () => void {
  const invalidateOrderCache: OrderEventListener = async (event: OrderStatusChangedEvent) => {
    if (event.type === "order.status-changed") await invalidateOrders(queryClient);
  };
  return events.subscribe(invalidateOrderCache);
}
`);
      eventWire = { bus, adapter };
    }

  return eventWire;
}

function renderQueryFeature(reference: ReferenceArchitecture, integrations: readonly ResolvedLibraryIntegration[], selectedExamples: readonly Example[], context: QuerySeedContext) {
  const { state, transportPaths, getNode, add, operationDirectory, alias, bindings, features, setupInitializers } = context;
    const owner = reference.nodes.find((entry) => entry.role === "feature")?.owner;
    const integration = integrations.find((entry) => entry.owner === owner);
    if (!integration) return;
    state.activeExample = selectedExamples.find((entry) => entry.id === integration.seed!.example && entry.owner === owner) ?? null;
    if (!state.activeExample) return;
    const resolvedExample = resolveQueryExamplePaths(reference);
    const feature = getNode(reference, "feature.boundary");
    const domain = getNode(reference, "feature.domain");
    const api = getNode(reference, "feature.backend-integration.infrastructure.api");
    const cache = getNode(reference, "feature.server-cache.infrastructure.api.cache");
    const portsAndAdapters = reference.extensionRecord.some((entry) => entry.id === "ports-and-adapters" && entry.enabled);
    const adapters = resolvedExample.directories.adapters;
    const ui = getNode(reference, "feature.ui-components");
    const composition = getNode(reference, "feature.composition");
    getNode(reference, "feature.public-entry");

    const httpClient = decisionValue(reference, "http-client") ?? "shared";
    const transportId = httpClient === "shared"
      ? "transport.shared-http"
      : httpClient === "feature" ? "feature.http-client.feature.infrastructure-http" : null;
    if (!transportId) throw new TypeError(`TanStack Query does not recognize the resolved HTTP client choice "${httpClient}".`);
    const transport = getNode(reference, transportId);
    const transportKey = `${transport.path}\0${state.activeExample.id}`;
    let transportClient = transportPaths.get(transportKey);
    if (transportClient === undefined) {
      transportClient = add(transport, "fetch-json.ts", `export async function fetchJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await fetch(path, { ...options, headers });
  if (!response.ok) throw new Error("Request failed with status " + response.status + ".");
  return response.json() as Promise<T>;
}
`);
      transportPaths.set(transportKey, transportClient);
    }

    const applicationLayout = decisionValue(reference, "use-case-organization") ?? "flat";
    if (!new Set(["flat", "read-write"]).has(applicationLayout)) {
      throw new TypeError(`TanStack Query does not recognize the resolved use-case organization "${applicationLayout}".`);
    }
    const readOperation = applicationLayout === "read-write"
      ? operationDirectory(reference, "feature.use-case-organization.read-write.application-read")
      : operationDirectory(reference, "feature.use-case-organization.flat.application-use-cases");
    const writeOperation = applicationLayout === "read-write"
      ? operationDirectory(reference, "feature.use-case-organization.read-write.application-write")
      : readOperation;
    const ports = portsAndAdapters ? resolvedExample.directories.applicationPorts : null;
    const contractDirectory = ports ?? readOperation;

    const apiLayout = decisionValue(reference, "api-operations") ?? "flat";
    const contracts = decisionValue(reference, "api-contracts") ?? "colocated";
    const invalidation = decisionValue(reference, "cache-invalidation") ?? "colocated";
    if (!new Set(["flat", "read-write"]).has(apiLayout) || !new Set(["colocated", "dto"]).has(contracts) ||
        !new Set(["colocated", "events"]).has(invalidation)) {
      throw new TypeError("TanStack Query needs supported resolved API, contract, and invalidation choices.");
    }

    const { model, port, listUseCase, changeUseCase, eventMode, events } = renderOrderApplication({ context, domain, contractDirectory, readOperation, writeOperation, reference, resolvedExample, invalidation });

    const apiGateway = renderOrdersApi({ context, contracts, reference, model, port, feature, api, apiLayout, transportClient, portsAndAdapters, adapters, resolvedExample });

    const cacheQueries = add(cache, "orders-queries.ts", `export const ordersQueryKey = ["orders", ${quote(feature.owner)}] as const;
`);

    const queryOptions = add(composition, "orders-query-options.ts", `${renderSeedImportBlock([
      [alias(listUseCase), `import { listOrders } from ${quote(alias(listUseCase))};`],
      [alias(apiGateway), `import { ordersApi } from ${quote(alias(apiGateway))};`],
      [alias(cacheQueries), `import { ordersQueryKey } from ${quote(alias(cacheQueries))};`],
    ], [])}

export function ordersQueryOptions(): {
  queryKey: typeof ordersQueryKey;
  queryFn: (context: { readonly signal: AbortSignal }) => ReturnType<typeof ordersApi.list>;
  retry: false;
} {
  return { queryKey: ordersQueryKey, queryFn: ({ signal }) => listOrders(ordersApi, signal), retry: false };
}
`, { path: resolvedExample.paths.queryOptions });
    const invalidateFile = add(cache, "invalidate-orders.ts", `${renderSeedImportBlock([
      [alias(cacheQueries), `import { ordersQueryKey } from ${quote(alias(cacheQueries))};`],
    ], [["@tanstack/query-core", `import type { QueryClient } from "@tanstack/query-core";`]])}

export function invalidateOrders(queryClient: Pick<QueryClient, "invalidateQueries">): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: ordersQueryKey });
}
`);

    const component = add(ui, "order-list.tsx", `${renderSeedImportBlock([], [
      [alias(model), `import type { Order } from ${quote(alias(model))};`],
      ["react", `import type { ReactElement } from "react";`],
    ])}

interface OrderListProps {
  readonly orders: readonly Order[];
  readonly loading: boolean;
  readonly error: string;
  readonly saving: boolean;
  readonly mutationError: string;
  readonly saved: boolean;
  readonly onRetry: () => void;
  readonly onToggleStatus: (order: Order) => void;
}

export function OrderList({ orders, loading, error, saving, mutationError, saved, onRetry, onToggleStatus }: OrderListProps): ReactElement {
  return <section aria-label=${quote(`${feature.owner} orders`)}>
    <h2>Orders</h2>
    {loading && <p role="status">Loading orders...</p>}
    {error && <div role="alert">{error}<button type="button" onClick={onRetry}>Retry</button></div>}
    {!loading && !error && orders.length === 0 && <p role="status">No orders yet.</p>}
    {orders.length > 0 && <ul>{orders.map((order) => <li key={order.id}>
      <span>{order.item}</span>
      <span>{order.status === "pending" ? "Pending" : "Ready"}</span>
      <button type="button" disabled={saving} onClick={() => onToggleStatus(order)}>
        {order.status === "pending" ? "Mark ready" : "Reopen"}
      </button>
    </li>)}</ul>}
    {mutationError && <p role="alert">{mutationError}</p>}
    {saved && <p role="status">Order status saved.</p>}
  </section>;
}
`);

    const eventWire = renderOrderEventWiring(context, reference, events, invalidateFile);

    const compositionScope = eventWire ? add(composition, "order-composition-scope.ts", `${renderSeedImportBlock([
      [alias(eventWire.adapter), `import { connectOrderCacheInvalidation } from ${quote(alias(eventWire.adapter))};`],
      [alias(eventWire.bus), `import { createOrderEventBus } from ${quote(alias(eventWire.bus))};`],
    ], [["@tanstack/query-core", `import type { QueryClient } from "@tanstack/query-core";`]])}

type OrderCompositionScope = {
  readonly events: ReturnType<typeof createOrderEventBus>;
  references: number;
  disconnect: (() => void) | null;
};

const compositionScopes = new WeakMap<QueryClient, OrderCompositionScope>();

export function getOrderCompositionScope(queryClient: QueryClient): OrderCompositionScope {
  let scope = compositionScopes.get(queryClient);
  if (!scope) {
    scope = { events: createOrderEventBus(), references: 0, disconnect: null };
    compositionScopes.set(queryClient, scope);
  }
  return scope;
}

export function initializeOrdersComposition(queryClient: QueryClient): () => void {
  const scope = getOrderCompositionScope(queryClient);
  scope.references += 1;
  if (scope.references === 1) scope.disconnect = connectOrderCacheInvalidation(scope.events, queryClient);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    scope.references -= 1;
    if (scope.references === 0) {
      scope.disconnect?.();
      scope.disconnect = null;
    }
  };
}
`) : null;

    const featureImports = renderSeedImportBlock([
      ["@tanstack/react-query", `import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";`],
      [alias(changeUseCase), `import { changeOrderStatus } from ${quote(alias(changeUseCase))};`],
      [alias(apiGateway), `import { ordersApi } from ${quote(alias(apiGateway))};`],
      ...(!eventWire ? [[alias(invalidateFile), `import { invalidateOrders } from ${quote(alias(invalidateFile))};`]] : []),
      [alias(queryOptions), `import { ordersQueryOptions } from ${quote(alias(queryOptions))};`],
      [alias(component), `import { OrderList } from ${quote(alias(component))};`],
      ...(compositionScope ? [[alias(compositionScope), `import { getOrderCompositionScope } from ${quote(alias(compositionScope))};`]] : []),
    ], [
      [alias(model), `import type { Order } from ${quote(alias(model))};`],
      ["react", `import type { ReactElement } from "react";`],
    ]);
    const featureComponent = add(composition, "orders-feature.tsx", `${featureImports}

export function OrdersFeature(): ReactElement {
  const queryClient = useQueryClient();
  ${eventWire ? `const eventBus = getOrderCompositionScope(queryClient).events;` : ""}
  const query = useQuery(ordersQueryOptions());
  const mutation = useMutation({
    mutationFn: (order: Order) => changeOrderStatus(ordersApi, order${eventWire ? ", eventBus" : ""}),
    ${eventWire ? "// The application event subscriber awaits invalidation before this mutation succeeds." : "onSuccess: async () => { await invalidateOrders(queryClient); },"}
  });
  return <OrderList orders={query.data ?? []} loading={query.isLoading}
    error={query.error instanceof Error ? query.error.message : query.isError ? "Unable to load orders." : ""}
    saving={mutation.isPending} mutationError={mutation.error instanceof Error ? mutation.error.message : ""}
    saved={mutation.isSuccess} onRetry={() => { void query.refetch(); }}
    onToggleStatus={(order) => mutation.mutate(order)} />;
}
`, { path: resolvedExample.paths.featureComponent });

    const entryPath = getNode(reference, "feature.public-entry").path;
    bindings.push({ owner: feature.owner, exportName: "OrdersFeature", key: `${feature.owner}-orders`,
      publicExports: [
        { exportName: "OrdersFeature", path: featureComponent },
        ...(compositionScope ? [{ exportName: "initializeOrdersComposition", path: compositionScope }] : []),
      ],
    });
    if (eventWire) setupInitializers.push({ owner: feature.owner, entryPath });
    features.push({ owner: feature.owner, bindingPath: featureComponent, entryPath,
      apiPath: api.path, cachePath: cache.path, cacheQueriesPath: cacheQueries, componentPath: component,
      listUseCasePath: listUseCase, changeUseCasePath: changeUseCase, transportPath: transportClient, eventMode });
}

/** Generate the selected integration's provider and any explicitly selected examples. */
export function createQuerySeedSource(
  design: ClientDesign, references: readonly ReferenceArchitecture[], sourceEntries: readonly SourceEntry[],
  integrations: readonly ResolvedLibraryIntegration[], selectedExamples: readonly Example[] = [],
  startersEnabled = true,
): RuntimeContribution & { entries: SourceEntry[]; features: QueryFeature[] } {
  const context = createQuerySeedContext(design, sourceEntries);
  const { output, features, bindings, setupInitializers, getNode, alias, add } = context;
  for (const reference of references) renderQueryFeature(reference, integrations, selectedExamples, context);

  const providers = [];
  const collisionFiles: string[] = [];
  const providerExamples = selectedExamples.filter((example) => integrations.some((integration) =>
    integration.owner === example.owner && integration.seed?.example === example.id));
  const providerExample = providerExamples[0] ?? null;
  if (integrations.length > 0 && (providerExample || startersEnabled)) {
    const appProviders = getNode(references[0], "repository.app-providers");
    const initializer = (index: number) => index === 0 ? "initializeOrdersComposition" : `initializeOrders${index}`;
    const initializerImports = setupInitializers.map(({ entryPath }, index) =>
      [alias(entryPath), `import { initializeOrdersComposition${index ? ` as ${initializer(index)}` : ""} } from ${quote(alias(entryPath))};`]);
    const providerImports = renderSeedImportBlock([
      ["@tanstack/query-core", `import { QueryClient } from "@tanstack/query-core";`],
      ["@tanstack/react-query", `import { QueryClientProvider } from "@tanstack/react-query";`],
      ["react", `import { ${setupInitializers.length > 0 ? "useEffect, " : ""}useState } from "react";`],
      ...initializerImports,
    ], [["react", `import type { ReactElement, ReactNode } from "react";`]]);
    const cleanupBody = setupInitializers.length > 0
      ? `\n  useEffect(() => {\n    const cleanups = [${setupInitializers.map((_, index) => `${initializer(index)}(queryClient)`).join(", ")}];\n    return () => {\n      for (let index = cleanups.length - 1; index >= 0; index -= 1) cleanups[index]();\n    };\n  }, [queryClient]);\n`
      : "\n";
    const providerPath = add(appProviders, "query-client-provider.tsx", `${providerImports}\n\ninterface ApplicationProvidersProps {\n  readonly children: ReactNode;\n}\n\nexport function ApplicationProviders({ children }: ApplicationProvidersProps): ReactElement {\n  const [queryClient] = useState(() => new QueryClient());${cleanupBody}  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;\n}\n`, {
      templateId: "seed.runtime.tanstack-query.provider",
      example: providerExample,
      ...(providerExamples.length ? {
        provenance: providerExamples.flatMap((example) => exampleSourceMetadata(example).provenance),
      } : {}),
    });
    if (setupInitializers.length > 1) collisionFiles.push(providerPath);
    providers.push({ exportName: "ApplicationProviders", path: providerPath });
  }

  return { entries: output, features, bindings, providers, collisionFiles,
    tooling: createQuerySeedTooling(`${design.paths.tests}/e2e`, features, selectedExamples[0]?.id,
      Object.values(design.applications ?? {})[0]?.root ?? ".", Object.keys(design.applications ?? {})[0] ?? "client") };
}
