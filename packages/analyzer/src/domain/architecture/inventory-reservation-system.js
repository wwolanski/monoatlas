import { fastifySeedRoutes } from "#src/domain/architecture/fastify-config.js";

const STOCK_AVAILABILITY_PATH = "/api/v1/inventory/:sku/availability";
const STOCK_RESERVATION_PATH = "/api/v1/inventory/reservations";

function response(status, contentType = "application/json") {
  return { status, contentType };
}

/** Add the catalogued stock HTTP example to a declared React/API/contracts repository. */
export function configureInventoryReservationExample(config) {
  const next = structuredClone(config);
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
  const fastify = api.architecture.fastify;
  const routes = [
    {
      file: "src/app/plugins/health.ts", kind: "technical", method: "GET", url: "/health",
      body: false, query: false, success: [response(200)], errors: [],
    },
    {
      file: availabilityFile.slice(apiRoot.length + 1), kind: "business", method: "GET", url: STOCK_AVAILABILITY_PATH,
      body: false, query: false, success: [response(200)], errors: [response(404)],
    },
    {
      file: reservationFile.slice(apiRoot.length + 1), kind: "business", method: "POST", url: STOCK_RESERVATION_PATH,
      body: true, query: false, success: [response(200)], errors: [response(400), response(404), response(409)],
    },
  ];

  api.architecture.fastify = {
    version: 1,
    registration: fastify?.registration ?? "explicit",
    entry: { file: "src/app/assembly/build-app.ts", export: "buildApp" },
    modules: Object.fromEntries(api.units.map((unit) => [unit, `src/modules/${unit}/${api.architecture.entries.public}`])),
    autoloadEntries: fastify?.registration === "autoload"
      ? ["src/app/plugins/health.ts", `src/modules/*/${api.architecture.entries.public}`] : [],
    routes: fastifySeedRoutes(routes),
  };

  contracts.scaffolding = { examples: true };
  core.scaffolding = { examples: true };
  next.system = {
    ...next.system,
    version: 1,
    scaffolding: { http: "proxy", persistence: "memory", plugins: {
      cors: false, rateLimit: false, headers: false, multipart: false, logger: false,
    } },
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
      applications: { ...next.system?.authentication?.applications, api: { active: false } },
      routes: { ...next.system?.authentication?.routes, "stock-availability": { access: "public" }, "stock-reservation": { access: "public" } },
    },
  };
  return next;
}
