import { fastifySeedRoutes } from "#src/features/architecture/domain/fastify-config.js";
import type { FastifyArchitectureConfig, RepositoryModelConfig, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { createServerHttp } from "#src/features/architecture/domain/server-runtime-config.js";

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };

const STOCK_AVAILABILITY_PATH = "/api/v1/inventory/:sku/availability";
const STOCK_RESERVATION_PATH = "/api/v1/inventory/reservations";

function response(status: number, contentType = "application/json") {
  return { status, contentType };
}

/** Add the catalogued stock HTTP example to a declared React/API/contracts repository. */
export function configureInventoryReservationExample(config: RepositoryModelConfig): RepositoryModelConfig {
  const next = structuredClone(config) as Mutable<RepositoryModelConfig>;
  const { api, client } = next.applications;
  const { contracts, core } = next.packages;
  if (api?.profile.id !== "node-server" || !api.units.includes("inventory")) {
    throw new TypeError("The stock example requires the inventory module in the api application.");
  }
  if (client?.profile.id !== "react-client" || !client.units.includes("inventory")) {
    throw new TypeError("The stock example requires the inventory feature in the client application.");
  }
  if (contracts?.contract?.kind !== "contracts" || core?.contract?.kind !== "pure") {
    throw new TypeError("The stock example requires the contracts and core package blueprints.");
  }

  const apiRoot = next.workspaces[api.workspaceId].root;
  const contractRoot = next.workspaces[contracts.workspaceId].root;
  const availabilityFile = `${apiRoot}/src/modules/inventory/presentation/http/stock-availability.ts`;
  const reservationFile = `${apiRoot}/src/modules/inventory/presentation/http/stock-reservation.ts`;
  const inventoryContractFile = `${contractRoot}/src/contracts/inventory.ts`;
  const server = api.architecture as Mutable<ServerArchitectureConfig>;
  const fastify = server.fastify;
  // This helper authors a new example proposal when HTTP has not been selected.
  // Existing declarations remain strict: an incomplete Fastify declaration is not repaired here.
  const http = fastify === undefined ? createServerHttp(server) : fastify;
  if (!http.options) throw new TypeError("The stock example requires complete Fastify HTTP options.");
  const inventoryModule = server.modules.inventory;
  if (inventoryModule.storage === undefined) inventoryModule.storage = "memory";
  const routes: FastifyArchitectureConfig["routes"] = [
    {
      file: "src/app/plugins/health.ts", kind: "technical" as const, method: "GET" as const, url: "/health",
      body: false, query: false, success: [response(200)], errors: [],
    },
    {
      file: availabilityFile.slice(apiRoot.length + 1), kind: "business", method: "GET", url: STOCK_AVAILABILITY_PATH,
      body: false, query: false, success: [response(200)], errors: [response(404), ...(http.options.jwt ? [response(401)] : [])],
    },
    {
      file: reservationFile.slice(apiRoot.length + 1), kind: "business", method: "POST", url: STOCK_RESERVATION_PATH,
      body: true, query: false, success: [response(200)], errors: [response(400), response(404), response(409), ...(http.options.jwt ? [response(401)] : [])],
    },
    ...(http.options.openapiPublication ? [{
      file: http.entry.file, kind: "technical" as const, method: "GET" as const, url: http.options.openapiPublication.route,
      body: false, query: false, success: [], errors: [],
    }] : []),
  ];

  Object.assign(server, { fastify: {
    ...http,
    registration: http.registration ?? "explicit",
    options: structuredClone(http.options),
    modules: { ...http.modules, inventory: "src/modules/inventory/register-http.ts" },
    autoloadEntries: http.registration === "autoload"
      ? [...new Set([...http.autoloadEntries, "src/app/plugins/health.ts", "src/modules/*/register-http.ts"])] : [],
    routes: fastifySeedRoutes(routes),
  } satisfies FastifyArchitectureConfig });

  if (!client.transport) client.transport = { api: "api", mode: "proxy" };

  contracts.scaffolding = { examples: true };
  core.scaffolding = { examples: true };
  next.system = {
    ...next.system,
    version: 1,
    contracts: {
      ...next.system?.contracts,
      inventory: {
        owner: "contracts",
        publicEntry: ".",
        version: "1.0.0",
        schemas: {
          StockAvailabilitySchema: { export: "StockAvailabilitySchema", source: inventoryContractFile },
          StockReservationRequestSchema: { export: "StockReservationRequestSchema", source: inventoryContractFile },
          StockReservationResultSchema: { export: "StockReservationResultSchema", source: inventoryContractFile },
        },
      },
    },
    operations: {
      ...next.system?.operations,
      "stock-availability": {
        owner: "api", method: "GET", path: STOCK_AVAILABILITY_PATH, source: availabilityFile,
        routeExport: "stockAvailabilityPlugin",
        contract: { id: "inventory", responseStatuses: [200], schemas: { response: "StockAvailabilitySchema" } },
      },
      "stock-reservation": {
        owner: "api", method: "POST", path: STOCK_RESERVATION_PATH, source: reservationFile,
        routeExport: "stockReservationPlugin",
        contract: { id: "inventory", responseStatuses: [200], schemas: {
          body: "StockReservationRequestSchema", response: "StockReservationResultSchema",
        } },
      },
    },
    consumers: {
      ...next.system?.consumers,
      api: { owner: "api", contract: "inventory", publicEntry: ".", version: "1.0.0" },
      client: { owner: "client", contract: "inventory", publicEntry: ".", version: "1.0.0" },
    },
    artifacts: next.system?.artifacts ?? {},
    environment: next.system?.environment ?? { keys: {} },
    authentication: {
      applications: { ...next.system?.authentication?.applications, api: { active: Boolean(http.options.jwt) } },
      routes: { ...next.system?.authentication?.routes,
        "stock-availability": { access: http.options.jwt ? "authenticated" : "public" },
        "stock-reservation": { access: http.options.jwt ? "authenticated" : "public" } },
    },
  };
  return next;
}
