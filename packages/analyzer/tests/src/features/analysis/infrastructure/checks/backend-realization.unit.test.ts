import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { observeBackendRealizationSources } from "#src/features/analysis/infrastructure/checks/backend-realization.js";

const roots: string[] = [];
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-backend-realization-"));
  roots.push(root);
  const write = (file: string, contents: string) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
    return file;
  };
  return { root, write };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("observeBackendRealizationSources", () => {
  it("requires a value call to the selected transport through a helper", () => {
    const { root, write } = fixture();
    const shared = write("src/shared/http/client.ts", "export const httpRequest = (url: string) => fetch(url);");
    const definition = write("src/features/orders/infrastructure/api/orders.ts", `
      import { httpRequest as send } from "@/transport";
      function request(path: string) { return send(path); }
      export function list() { return request("/orders"); }
    `);
    const observe = (target: string | null) => observeBackendRealizationSources(root, {
      extension: "backend-integration", definitionPaths: [definition], productionFiles: [definition], transportPath: shared,
      importEdges: [{ from: definition, specifier: "@/transport", target }],
    }).definitions;
    expect(observe(shared)).toMatchObject([{ site: { symbol: "list" } }]);
    expect(observe(null)).toEqual([]);
    expect(observe("src/features/other/infrastructure/http/client.ts")).toEqual([]);
  });

  it("does not grant backend definition or use for a matching injected type and a local stub", () => {
    const { root, write } = fixture();
    const contract = write("src/shared/http/client.types.ts", "export type Client = { request(path: string): Promise<string[]> };");
    const definition = write("src/features/orders/infrastructure/api/orders.ts", `
      import type { Client } from "@/shared/http/client.types.ts";
      export function ordersApi(api: Client, id: string) {
        const base = "/companies/" + id;
        return { list: () => api.request(base + "/orders") };
      }
    `);
    const consumer = write("src/features/orders/composition/load.ts", `
      import { ordersApi } from "../infrastructure/api/orders.js";
      export function load() { return ordersApi({ request: async () => [] }, "42").list(); }
    `);
    const result = observeBackendRealizationSources(root, {
      extension: "backend-integration", definitionPaths: [definition], productionFiles: [definition, consumer],
      transportPath: "src/shared/http/client.ts",
      importEdges: [{ from: definition, specifier: "@/shared/http/client.types.ts", target: contract }],
    });
    expect(result.definitions).toEqual([]);
  });

  it("links an owned backend transport definition to a production operation through a value import and call", () => {
    const { root, write } = fixture();
    const definition = write("src/features/orders/infrastructure/api/orders-client.ts", `
      export function createOrdersClient(baseUrl: string) {
        return { list: () => fetch(baseUrl + "/orders") };
      }
    `);
    const consumer = write("src/features/orders/application/list-orders.ts", `
      import { createOrdersClient as makeClient } from "../infrastructure/api/orders-client.js";
      export function listOrders() { return makeClient("/api").list(); }
    `);
    const result = observeBackendRealizationSources(root, { extension: "backend-integration", definitionPaths: [definition], productionFiles: [definition, consumer] });
    expect(result).toMatchObject({ complete: true, definitions: [{ site: { path: definition, symbol: "createOrdersClient" }, consumers: [{ path: consumer, symbol: "listOrders" }] }] });
  });

  it("recognizes the generated fetchJson shared transport helper with a literal owned endpoint", () => {
    const { root, write } = fixture();
    const definition = write("src/features/orders/infrastructure/api/list-orders-api.ts", `
      import { fetchJson } from "@/shared/http/_fetch-json.example.js";
      export async function listOrdersFromApi() { return fetchJson("/demo-api/orders/orders"); }
    `);
    const consumer = write("src/features/orders/application/list-orders.ts", `
      import { listOrdersFromApi } from "../infrastructure/api/list-orders-api.js";
      export function listOrders() { return listOrdersFromApi(); }
    `);
    const result = observeBackendRealizationSources(root, { extension: "backend-integration", definitionPaths: [definition], productionFiles: [definition, consumer] });
    expect(result).toMatchObject({ complete: true, definitions: [{ site: { path: definition, symbol: "listOrdersFromApi" }, consumers: [{ path: consumer, symbol: "listOrders" }] }] });
  });

  it("recognizes an owned endpoint operation without requiring a conventional symbol name", () => {
    const { root, write } = fixture();
    const definition = write("src/features/orders/infrastructure/api/orders.ts", `
      export function execute() { return fetch("/orders"); }
    `);
    const consumer = write("src/features/orders/application/load.ts", `
      import { execute as run } from "../infrastructure/api/orders.js";
      export function load() { return run(); }
    `);
    const result = observeBackendRealizationSources(root, { extension: "backend-integration", definitionPaths: [definition],
      productionFiles: [definition, consumer] });
    expect(result).toMatchObject({ definitions: [{ site: { path: definition, symbol: "execute" },
      consumers: [{ path: consumer, symbol: "load" }] }] });
  });

  it("requires transport provenance instead of a client-like receiver name", () => {
    const { root, write } = fixture();
    const fake = write("src/features/orders/infrastructure/api/fake.ts", `
      export function lookLikeApi(api: unknown) { return api.get("/orders"); }
      import type { request } from "@web/shared/http/client.js";
      export function typeOnlyTransport() { return request("/orders"); }
      export function shadowedFetch(fetch: (path: string) => unknown) { return fetch("/orders"); }
    `);
    const alias = write("src/features/orders/infrastructure/api/real.ts", `
      import { request as send } from "@web/shared/http/client.js";
      export function execute() { return send("/orders"); }
    `);
    const result = observeBackendRealizationSources(root, { extension: "backend-integration", definitionPaths: [fake, alias],
      productionFiles: [fake, alias] });
    expect(result.definitions.map(({ site }) => [site.path, site.symbol])).toEqual([[alias, "execute"]]);
  });

  it("recognizes an axios.create client alias from an imported axios factory", () => {
    const { root, write } = fixture();
    const definition = write("src/features/orders/infrastructure/api/orders.ts", `
      import axios from "axios";
      const client = axios.create({ baseURL: "/api" });
      export const orders = { load: () => client.get("/orders") };
    `);
    const result = observeBackendRealizationSources(root, { extension: "backend-integration", definitionPaths: [definition],
      productionFiles: [definition] });
    expect(result.definitions.map(({ site }) => site.symbol)).toEqual(["orders"]);
  });

  it("requires a call to the owned export and ignores unused member and unrelated namespace references", () => {
    const { root, write } = fixture();
    const definition = write("src/features/orders/infrastructure/api/orders.ts", `
      export const backend = { execute: () => fetch("/orders") };
      export const unrelated = "metadata";
    `);
    const unusedMember = write("src/features/orders/application/unused.ts", `
      import { backend } from "../infrastructure/api/orders.js";
      void backend.execute;
    `);
    const unrelatedNamespace = write("src/features/orders/application/unrelated.ts", `
      import * as operations from "../infrastructure/api/orders.js";
      export function run() { return operations.unrelated(); }
    `);
    const realCall = write("src/features/orders/application/run.ts", `
      import { backend } from "../infrastructure/api/orders.js";
      export function run() { return backend.execute(); }
    `);
    const result = observeBackendRealizationSources(root, { extension: "backend-integration", definitionPaths: [definition],
      productionFiles: [definition, unusedMember, unrelatedNamespace, realCall] });
    const backend = result.definitions.find(({ site }) => site.symbol === "backend");
    expect(backend?.consumers).toMatchObject([{ path: realCall, symbol: "run" }]);
    expect(result.definitions).toHaveLength(1);
  });

  it("recognizes a feature-owned requestJson wrapper over the shared infrastructure HTTP client", () => {
    const { root, write } = fixture();
    const definition = write("src/features/notes/infrastructure/api/notes-request.ts", `
      import { requestJson } from "#src/features/notes/infrastructure/http/client.ts";
      export function requestNote(baseUrl: string) { return requestJson(baseUrl + "/api/v1/notes"); }
    `);
    const consumer = write("src/features/notes/infrastructure/api/notes-http.ts", `
      import { requestNote } from "#src/features/notes/infrastructure/api/notes-request.ts";
      export function createNotesHttp(baseUrl: string) { return { list: () => requestNote(baseUrl) }; }
    `);
    const result = observeBackendRealizationSources(root, { extension: "backend-integration", definitionPaths: [definition], productionFiles: [definition, consumer],
      importEdges: [{ from: consumer, specifier: "#src/features/notes/infrastructure/api/notes-request.ts", target: definition }] });
    expect(result).toMatchObject({ complete: true, definitions: [{ site: { path: definition, symbol: "requestNote" }, consumers: [{ path: consumer, symbol: "list" }] }] });
  });

  it("recognizes an HTTP operation class through a forwarded instance and excludes a nearby decoy", () => {
    const { root, write } = fixture();
    const client = write("src/shared/http/client.ts", `
      export function request(url: string) { return fetch(url); }
      export function requestConditional(url: string) { return fetch(url); }
    `);
    const runner = write("src/features/operations/infrastructure/api/operations-runner.ts", `
      import { request, requestConditional } from "@web/shared/http/client.js";
      const endpoint = (id: string) => "/api/runs/" + id;
      export class OperationsRunner {
        async connect() { return request("/api/workspace"); }
        async status(id: string) { return requestConditional(endpoint(id)); }
      }
    `);
    const decoy = write("src/features/operations/infrastructure/api/operations-note.ts", `
      export class OperationsNote { endpoint(id: string) { return "/api/runs/" + id; } }
    `);
    const composition = write("src/features/operations/composition/operations-feature.tsx", `
      import { OperationsRunner } from "../infrastructure/api/operations-runner.js";
      import { OperationsPage } from "../ui/operations-page.js";
      const runner = new OperationsRunner();
      const activeRunner = runner;
      export function composeOperations() { return <OperationsPage runner={activeRunner} />; }
    `);
    const component = write("src/features/operations/ui/operations-page.tsx", `
      import { useOperationRun } from "../hooks/use-operation-run.js";
      export function OperationsPage({ runner }: { runner: OperationsRunnerPort }) { return useOperationRun(runner); }
    `);
    const hook = write("src/features/operations/ui/hooks/use-operation-run.ts", `
      export function useOperationRun(runner: OperationsRunnerPort) { runner.start([]); runner.status("x"); }
    `);
    const result = observeBackendRealizationSources(root, { extension: "backend-integration", definitionPaths: [runner, decoy],
      productionFiles: [client, runner, decoy, composition, component, hook], importEdges: [
        { from: composition, specifier: "../infrastructure/api/operations-runner.js", target: runner },
        { from: composition, specifier: "../ui/operations-page.js", target: component },
        { from: component, specifier: "../hooks/use-operation-run.js", target: hook },
      ] });
    expect(result.definitions.map(({ site }) => site)).toMatchObject([{ path: runner, symbol: "OperationsRunner" }]);
    expect(result.definitions[0]?.consumers).toMatchObject([{ path: hook, symbol: "useOperationRun" }]);
  });

  it("does not count a bare construction or a nearby class without transport as backend use", () => {
    const { root, write } = fixture();
    const runner = write("src/features/operations/infrastructure/api/operations-runner.ts", `
      import { request } from "@web/shared/http/client.js";
      export class OperationsRunner { start() { return request("/api/runs"); } }
    `);
    const decoy = write("src/features/operations/infrastructure/api/operations-note.ts", `
      export class OperationsNote { endpoint(id: string) { return "/api/runs/" + id; } }
    `);
    const composition = write("src/features/operations/composition/operations-feature.ts", `
      import { OperationsRunner } from "../infrastructure/api/operations-runner.js";
      export const runner = new OperationsRunner();
    `);
    const result = observeBackendRealizationSources(root, { extension: "backend-integration", definitionPaths: [runner, decoy],
      productionFiles: [runner, decoy, composition], importEdges: [
        { from: composition, specifier: "../infrastructure/api/operations-runner.js", target: runner },
      ] });
    expect(result.definitions).toMatchObject([{ site: { path: runner, symbol: "OperationsRunner" }, consumers: [] }]);
  });

  it("requires a call or value use and does not treat DTO imports as backend definitions", () => {
    const { root, write } = fixture();
    const definition = write("src/features/orders/infrastructure/api/orders-types.ts", `export interface OrdersDto { id: string }`);
    const importedOnly = write("src/features/orders/application/orders.ts", `import type { OrdersDto } from "../infrastructure/api/orders-types.js"; export type Result = OrdersDto;`);
    const unused = write("src/features/orders/application/unused.ts", `import { createOrdersClient } from "../infrastructure/api/orders-client.js"; export const ready = true;`);
    const client = write("src/features/orders/infrastructure/api/orders-client.ts", `export function createOrdersClient() { return fetch("/orders"); }`);
    const result = observeBackendRealizationSources(root, { extension: "backend-integration", definitionPaths: [definition, client], productionFiles: [definition, importedOnly, unused, client] });
    expect(result.definitions.map(({ site }) => site.symbol)).toEqual(["createOrdersClient"]);
    expect(result.definitions[0]?.consumers).toEqual([]);
  });

  it("recognizes selected TanStack query definitions and their actual production consumers", () => {
    const { root, write } = fixture();
    const definition = write("src/features/orders/infrastructure/cache/orders-query-options.ts", `
      import { queryOptions as buildOptions } from "@tanstack/react-query";
      export const ordersQueryOptions = () => buildOptions({ queryKey: ["orders"], queryFn: () => fetch("/orders") });
    `);
    const consumer = write("src/features/orders/ui/orders-view.tsx", `
      import { ordersQueryOptions } from "../infrastructure/cache/orders-query-options.js";
      export function OrdersView() { return useQuery(ordersQueryOptions()); }
    `);
    const result = observeBackendRealizationSources(root, { extension: "server-cache", mechanism: "tanstack-query", definitionPaths: [definition], productionFiles: [definition, consumer] });
    expect(result).toMatchObject({ complete: true, definitions: [{ site: { path: definition, symbol: "ordersQueryOptions" }, consumers: [{ path: consumer, symbol: "OrdersView" }] }] });
  });

  it("links a TanStack cache only when queryFn calls an API module in the same scope", () => {
    const { root, write } = fixture();
    const backend = write("src/features/orders/infrastructure/api/orders.ts", `export const ordersApi = { list() { return fetch("/api/orders"); } };`);
    const cache = write("src/features/orders/infrastructure/cache/orders-query-options.ts", `
      import { queryOptions as buildOptions } from "@tanstack/react-query";
      import { ordersApi } from "../api/orders.js";
      export const ordersQueryOptions = () => buildOptions({ queryKey: ["orders"], queryFn: () => ordersApi.list() });
    `);
    const consumer = write("src/features/orders/ui/orders-view.tsx", `
      import { ordersQueryOptions } from "../infrastructure/cache/orders-query-options.js";
      export function OrdersView() { return useQuery(ordersQueryOptions()); }
    `);
    const otherOwner = write("src/features/payments/infrastructure/api/payments.ts", `export function listPayments() { return fetch("/api/payments"); }`);
    const result = observeBackendRealizationSources(root, { extension: "server-cache", mechanism: "tanstack-query", backendFiles: [backend],
      definitionPaths: [cache], productionFiles: [backend, cache, consumer, otherOwner] });
    expect(result.definitions).toMatchObject([{ site: { path: cache, symbol: "ordersQueryOptions" }, consumers: [{ path: consumer, symbol: "OrdersView" }] }]);
  });

  it("does not link a cache through a bare queryFn name or an API in another owner", () => {
    const { root, write } = fixture();
    const backend = write("src/features/payments/infrastructure/api/payments.ts", `export function listPayments() { return fetch("/api/payments"); }`);
    const cache = write("src/features/orders/infrastructure/cache/orders-query-options.ts", `
      import { queryOptions } from "@tanstack/react-query";
      export const ordersQueryOptions = () => queryOptions({ queryKey: ["orders"], queryFn: () => fetch("/api/orders") });
    `);
    const consumer = write("src/features/orders/ui/orders-view.tsx", `
      import { ordersQueryOptions } from "../infrastructure/cache/orders-query-options.js";
      export function OrdersView() { return useQuery(ordersQueryOptions()); }
    `);
    const result = observeBackendRealizationSources(root, { extension: "server-cache", mechanism: "tanstack-query", backendFiles: [backend],
      definitionPaths: [cache], productionFiles: [backend, cache, consumer] });
    expect(result.definitions).toEqual([]);
  });

  it("keeps custom cache definitions bounded to explicit cache operations", () => {
    const { root, write } = fixture();
    const definition = write("src/features/orders/infrastructure/cache/orders-cache.ts", `
      export const ordersCache = { get: (key: string) => lookup(key), invalidate: (key: string) => remove(key) };
      export interface OrdersDto { id: string }
    `);
    const result = observeBackendRealizationSources(root, { extension: "server-cache", mechanism: "custom", definitionPaths: [definition], productionFiles: [definition] });
    expect(result.definitions.map(({ site }) => site.symbol)).toEqual(["ordersCache"]);
  });

  it("links a custom cache through renamed API and SDK bindings without package or domain names", () => {
    const { root, write } = fixture();
    const backend = write("src/features/orders/infrastructure/api/orders.ts", `
      export function load() { return fetch("/api/orders"); }
    `);
    const cache = write("src/features/orders/infrastructure/cache/memo.ts", `
      import { load as read } from "../api/orders.js";
      export const ledger = makeStore(() => read());
    `);
    const consumer = write("src/features/orders/ui/orders-view.ts", `
      import { ledger as memory } from "../infrastructure/cache/memo.js";
      export function OrdersView() { return memory(); }
    `);
    const result = observeBackendRealizationSources(root, { extension: "server-cache", mechanism: "none", backendFiles: [backend],
      definitionPaths: [cache], productionFiles: [backend, cache, consumer] });
    expect(result).toMatchObject({ definitions: [{ site: { path: cache, symbol: "ledger" },
      consumers: [{ path: consumer, symbol: "OrdersView" }] }] });
  });

  it("does not recognize cache names that appear only in comments", () => {
    const { root, write } = fixture();
    const backend = write("src/features/orders/infrastructure/api/orders.ts", `export function load() { return fetch("/api/orders"); }`);
    const cache = write("src/features/orders/infrastructure/cache/dummy.ts", `
      // queryOptions({ queryKey, queryFn }) is not an implementation.
      export function dummy() { return "nothing"; }
    `);
    const result = observeBackendRealizationSources(root, { extension: "server-cache", mechanism: "tanstack-query", backendFiles: [backend],
      definitionPaths: [cache], productionFiles: [backend, cache] });
    expect(result.definitions).toEqual([]);
  });

  it("links a TanStack cache invalidation operation through its owned query key and real production call", () => {
    const { root, write } = fixture();
    const backendOperation = write("src/features/orders/infrastructure/api/list-orders-api.ts", `
      import { fetchJson } from "@/shared/http/_fetch-json.example.js";
      export function listOrdersFromApi(signal?: AbortSignal) { return fetchJson("/api/orders", { signal }); }
    `);
    const backendAdapter = write("src/features/orders/infrastructure/api/orders-api.ts", `
      import { listOrdersFromApi } from "./list-orders-api.js";
      export const ordersApi = { list(signal?: AbortSignal) { return listOrdersFromApi(signal); } };
    `);
    const queryKey = write("src/features/orders/infrastructure/api/cache/orders-queries.ts", `export const ordersQueryKey = ["orders"] as const;`);
    const definition = write("src/features/orders/infrastructure/api/cache/invalidate-orders.ts", `
      import { ordersQueryKey } from "./orders-queries.js";
      import type { QueryClient } from "@tanstack/query-core";
      export function invalidateOrders(client: Pick<QueryClient, "invalidateQueries">) {
        return client.invalidateQueries({ queryKey: ordersQueryKey });
      }
    `);
    const queryOptions = write("src/features/orders/composition/orders-query-options.ts", `
      import { listOrders } from "../application/list-orders.js";
      import { ordersApi } from "../infrastructure/api/orders-api.js";
      import { ordersQueryKey } from "../infrastructure/api/cache/orders-queries.js";
      export const ordersQueryOptions = () => ({ queryKey: ordersQueryKey, queryFn: () => listOrders(ordersApi) });
    `);
    write("src/features/orders/application/list-orders.ts", `export function listOrders(api: { list(): unknown }) { return api.list(); }`);
    const consumer = write("src/features/orders/composition/orders-feature.tsx", `
      import { invalidateOrders } from "../infrastructure/api/cache/invalidate-orders.js";
      export function OrdersFeature(client: QueryClient) { return invalidateOrders(client); }
    `);
    const result = observeBackendRealizationSources(root, { extension: "server-cache", mechanism: "tanstack-query", backendFiles: [backendOperation, backendAdapter],
      definitionPaths: [queryKey, definition], productionFiles: [backendOperation, backendAdapter, queryKey, definition, queryOptions, consumer,
        "src/features/orders/application/list-orders.ts", backendOperation, backendAdapter] });
    expect(result.definitions).toMatchObject([{ site: { path: definition, symbol: "invalidateOrders" }, consumers: [{ path: consumer, symbol: "OrdersFeature" }] }]);
  });
});
