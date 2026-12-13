import type { ServerArchitectureConfig } from "#src/features/architecture/index.js";
import { serverModuleBoundaryPaths } from "#src/features/architecture/index.js";
import type { Operations } from "#src/features/seed/infrastructure/generation/generation-model.js";
import { relativeSeedPath } from "#src/features/seed/infrastructure/generation/relative-seed-path.js";
import { generatedEntry, runtimeHandlerFacadeExports } from "#src/features/seed/infrastructure/generation/server-module-files.js";

interface InventoryServerEntry {
  technical: boolean;
  module: string;
  role: string;
  owner: string;
  kind: "file";
  path: string;
  content: string;
  contentKind: "structural" | "base" | "starter" | "example";
  reason: { code: string; message: string; };
}

const operationIds = ["stock-availability", "stock-reservation"];

function sourcePath(path: string, ownerRoot: string) {
  if (!path.startsWith(ownerRoot + "/")) throw new TypeError(`Inventory route source "${path}" must belong to its declared API workspace.`);
  return path.slice(ownerRoot.length + 1);
}

function declaredRoute(operation: Operations[string], root: string, architecture: ServerArchitectureConfig) {
  const expected = operation.routeExport === "stockAvailabilityPlugin"
    ? { method: "GET", path: "/api/v1/inventory/:sku/availability" }
    : operation.routeExport === "stockReservationPlugin"
      ? { method: "POST", path: "/api/v1/inventory/reservations" }
      : null;
  if (!expected || operation.method !== expected.method || operation.path !== expected.path) {
    throw new TypeError(`Inventory route declaration ${operation.routeExport} uses an unsupported method, path, or export.`);
  }
  const file = sourcePath(operation.source, root);
  const route = architecture.fastify?.routes?.find((candidate) =>
    candidate.file === file && candidate.method === operation.method && candidate.url === operation.path);
  if (!route) throw new TypeError(`Inventory operation ${operation.method} ${operation.path} has no matching Fastify route declaration.`);
  return { ...operation, route };
}

function routeSource(operation: Operations[string], contractsPackage: string, corePackage: string, kind: string, authenticated: boolean) {
  const availability = kind === "availability";
  const responseType = availability ? "StockAvailability" : "StockReservationResult";
  const schemaExport = availability ? "StockAvailabilitySchema" : "StockReservationResultSchema";
  const method = availability ? "get" : "post";
  const imports = availability
    ? `import { ${schemaExport} } from ${JSON.stringify(contractsPackage)};\nimport type { ${responseType} } from ${JSON.stringify(contractsPackage)};`
    : `import { InsufficientStockError } from ${JSON.stringify(corePackage)};\nimport { StockReservationRequestSchema, ${schemaExport} } from ${JSON.stringify(contractsPackage)};\nimport type { StockReservationRequest, ${responseType} } from ${JSON.stringify(contractsPackage)};`;
  const params = availability
    ? `params: { type: "object", additionalProperties: false, required: ["sku"], properties: { sku: { type: "string", minLength: 1 } } },\n  `
    : "";
  const body = availability ? "" : "body: StockReservationRequestSchema,\n  ";
  const unauthorized = authenticated ? ", 401: errorResponse" : "";
  const implementation = availability
    ? `const available = readStock(request.params.sku);
      if (available === undefined) return reply.code(404).send({ statusCode: 404, error: "Not Found", message: "SKU is not present in inventory." });
      return reply.send({ sku: request.params.sku, available } satisfies StockAvailability);`
    : `try {
        const result = reserve(request.body.sku, request.body.quantity);
        if (!result) return reply.code(404).send({ statusCode: 404, error: "Not Found", message: "SKU is not present in inventory." });
        return reply.send(result);
      } catch (error) {
        if (error instanceof InsufficientStockError) {
          return reply.code(409).send({ statusCode: 409, error: "Conflict", message: error.message });
        }
        if (error instanceof RangeError) return reply.code(400).send({ statusCode: 400, error: "Bad Request", message: error.message });
        throw error;
      }`;

  return `import type { FastifyInstance } from "fastify";
import type { JsonSchemaToTsProvider } from "@fastify/type-provider-json-schema-to-ts";
${imports}

const errorResponse = { type: "object", properties: { statusCode: { type: "integer" }, error: { type: "string" }, message: { type: "string" } }, required: ["statusCode", "error", "message"], additionalProperties: true } as const;
export async function ${operation.routeExport}(
  app: FastifyInstance,
  options: { ${availability ? "readStock: (sku: string) => number | undefined" : "reserve: (sku: string, quantity: number) => StockReservationResult | undefined"} },
): Promise<void> {
  const typedApp = app.withTypeProvider<JsonSchemaToTsProvider>();
  typedApp.${method}(${JSON.stringify(operation.path)}, {
      schema: {
      ${params}${body}response: { 200: ${schemaExport}, 400: errorResponse, 404: errorResponse${availability ? "" : ", 409: errorResponse"}${unauthorized} },
    },
  }, async (request, reply) => {
    const { ${availability ? "readStock" : "reserve"} } = options;
    ${implementation}
  });
}
`;
}

function portSource() {
  return `export interface StockReservationPort {
  getAvailableStock(sku: string): number | undefined;
  saveAvailableStock(sku: string, available: number): void;
}
`;
}

function useCaseSource(corePackage: string, contractsPackage: string, portSpecifier: string | null) {
  return `import { reserveStock } from ${JSON.stringify(corePackage)};
import type { StockReservationPort } from ${JSON.stringify(portSpecifier)};
import type { StockReservationResult } from ${JSON.stringify(contractsPackage)};

export function createStockReservationUseCase(stock: StockReservationPort): (sku: string, requested: number) => StockReservationResult | undefined {
  return (sku, requested) => {
    const available = stock.getAvailableStock(sku);
    if (available === undefined) return undefined;
    const remaining = reserveStock(available, requested);
    stock.saveAvailableStock(sku, remaining);
    return { sku, reserved: requested, available: remaining };
  };
}
`;
}

function adapterSource(portSpecifier: string | null, warehousePackage?: string) {
  if (warehousePackage) return `import { createStockLedger } from ${JSON.stringify(warehousePackage)};
import type { StockReservationPort } from ${JSON.stringify(portSpecifier)};

export function createInMemoryStockAdapter(initial: Readonly<Record<string, number>>): StockReservationPort {
  return createStockLedger(initial);
}
`;
  return `import type { StockReservationPort } from ${JSON.stringify(portSpecifier)};

export function createInMemoryStockAdapter(initial: Readonly<Record<string, number>>): StockReservationPort {
  const stock = new Map(Object.entries(initial));
  return {
    getAvailableStock(sku) { return stock.get(sku); },
    saveAvailableStock(sku, available) { stock.set(sku, available); },
  };
}
`;
}

function compositionSource(moduleId: string, architecture: ServerArchitectureConfig, adapterSpecifier: string) {
  const layer = architecture.layers;
  const authenticated = Boolean(architecture.fastify!.options.jwt);
  const registrations = authenticated
    ? `  await app.register(async function authenticatedInventoryScope(scope: FastifyInstance) {
    scope.addHook("preHandler", async (request, reply) => {
      try {
        await request.jwtVerify();
      } catch {
        return reply.code(401).send({ statusCode: 401, error: "Unauthorized", message: "Authentication is required." });
      }
    });
    await scope.register(stockAvailabilityPlugin, { readStock: (sku) => stock.getAvailableStock(sku) });
    await scope.register(stockReservationPlugin, { reserve });
  });`
    : `  await app.register(stockAvailabilityPlugin, { readStock: (sku) => stock.getAvailableStock(sku) });
  await app.register(stockReservationPlugin, { reserve });`;
  return `import type { FastifyInstance } from "fastify";
import { stockAvailabilityPlugin } from "../${layer.presentation}/http/stock-availability.ts";
import { stockReservationPlugin } from "../${layer.presentation}/http/stock-reservation.ts";
import { createStockReservationUseCase } from "../${layer.application}/stock-reservation.ts";
import { createInMemoryStockAdapter } from "${adapterSpecifier}";

const initialStock: Readonly<Record<string, number>> = { "SKU-001": 24 };

export default async function register${moduleId[0].toUpperCase() + moduleId.slice(1)}Module(app: FastifyInstance): Promise<void> {
  const stock = createInMemoryStockAdapter(initialStock);
  const reserve = createStockReservationUseCase(stock);
${registrations}
}
`;
}

/** Render the explicitly declared inventory API operations for the POS repository seed. */
export function createInventoryServerEntries(
  { root, architecture, operations, contractsPackage = "@example/contracts", corePackage = "@example/core", warehousePackage }: { root: string; architecture: ServerArchitectureConfig; operations: Operations; contractsPackage?: string; corePackage?: string; warehousePackage?: string },
): InventoryServerEntry[] {
  if (!operationIds.some((id) => Object.hasOwn(operations ?? {}, id))) return [];
  if (operationIds.some((id) => !operations?.[id])) throw new TypeError("Inventory server example requires both stock availability and reservation operations.");
  const declared = operationIds.map((id) => declaredRoute(operations[id], root, architecture));
  const modulesRoot = architecture.directories.units;
  const moduleIds = declared.map((operation) => {
    const file = sourcePath(operation.source, root);
    if (!file.startsWith(`${modulesRoot}/`)) throw new TypeError(`Inventory operation source "${operation.source}" must be inside the declared modules root.`);
    return file.slice(modulesRoot.length + 1).split("/")[0];
  });
  if (moduleIds.some((id) => id !== moduleIds[0])) throw new TypeError("Stock availability and reservation routes must belong to the same API module.");
  const moduleId = moduleIds[0];
  const dedicated = architecture.modules[moduleId]?.portsAndAdapters;
  if (typeof dedicated !== "boolean") throw new TypeError(`Inventory API module "${moduleId}" must declare its ports-and-adapters layout.`);
  if (!architecture.fastify?.options) throw new TypeError("Inventory server generation requires complete Fastify HTTP options.");
  if (architecture.modules[moduleId].storage !== "memory") {
    throw new TypeError(`Inventory API module "${moduleId}" requires memory storage; the stock example does not generate a PostgreSQL adapter.`);
  }
  const expectedSources = ["stock-availability.ts", "stock-reservation.ts"].map((filename) =>
    `${root}/${modulesRoot}/${moduleId}/${architecture.layers.presentation}/http/${filename}`);
  if (declared.some((operation, index) => operation.source !== expectedSources[index])) {
    throw new TypeError("Inventory operation sources must use their declared module presentation/http filenames.");
  }
  const runtimeExports = {
    scheduled: (architecture.schedule?.jobs ?? []).filter(({ handler }) => handler.module === moduleId).map(({ handler }) => handler.export),
    worker: (architecture.workers?.consumers ?? []).filter(({ handler }) => handler.module === moduleId).map(({ handler }) => handler.export),
  };
  const inventoryExports = new Set(["createStockReservationUseCase", "StockReservationPort"]);
  const conflictingExport = [...new Set([...runtimeExports.scheduled, ...runtimeExports.worker])]
    .find((name) => inventoryExports.has(name));
  if (conflictingExport) {
    throw new TypeError(`The runtime handler export "${conflictingExport}" conflicts with an inventory public export in module "${moduleId}".`);
  }

  const entries = [];
  for (const [index, operation] of declared.entries()) {
    entries.push({ ...generatedEntry(operation.source, routeSource(operation, contractsPackage, corePackage,
      index === 0 ? "availability" : "reservation", Boolean(architecture.fastify.options.jwt)), "example"),
      technical: false, module: "presentation", role: "presentation", owner: moduleId });
  }
  const modulePath = `${root}/${modulesRoot}/${moduleId}`;
  const appLayer = architecture.layers.application;
  const moduleBoundaries = serverModuleBoundaryPaths(architecture, moduleId, modulePath);
  const portBoundary = moduleBoundaries.portsOut ?? moduleBoundaries.ports;
  const adapterBoundary = moduleBoundaries.adaptersOut ?? moduleBoundaries.adapters;
  const portPath = `${portBoundary}/stock-reservation-port.types.ts`;
  const adapterPath = `${adapterBoundary}/${dedicated ? "in-memory-stock-adapter.ts" : "in-memory-stock.ts"}`;
  const useCasePath = `${modulePath}/${appLayer}/stock-reservation.ts`;
  const compositionPath = `${modulePath}/${architecture.layers.composition}/fastify-plugin.ts`;
  const publicPath = `${modulePath}/${architecture.entries.public}`;
  const generated = [
    [portPath, portSource(), "application"],
    [useCasePath, useCaseSource(corePackage, contractsPackage, relativeSeedPath(useCasePath, portPath)), "application"],
    [adapterPath, adapterSource(relativeSeedPath(adapterPath, portPath), warehousePackage), "infrastructure"],
    [compositionPath, compositionSource(moduleId, architecture, relativeSeedPath(compositionPath, adapterPath)), "composition"],
    [publicPath, [
      `export { createStockReservationUseCase } from "${relativeSeedPath(publicPath, useCasePath)}";`,
      `export type { StockReservationPort } from "${relativeSeedPath(publicPath, portPath)}";`,
      ...runtimeHandlerFacadeExports(runtimeExports, appLayer),
      "",
    ].join("\n"), "application"],
    [`${modulePath}/register-http.ts`, `export { default } from "./${architecture.layers.composition}/fastify-plugin.ts";\n`, "presentation"],
  ];
  for (const [path, content, role] of generated) entries.push({
    ...generatedEntry(path, content, "example"), technical: role === "composition", module: role, role, owner: moduleId,
  });
  return entries;
}
