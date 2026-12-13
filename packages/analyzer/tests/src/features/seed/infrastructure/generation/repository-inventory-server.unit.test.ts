import { describe, expect, it } from "vitest";

import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { createServerHttp, createServerSchedule, createServerWorkers } from "#src/features/architecture/domain/server-runtime-config.js";
import { createInventoryServerEntries } from "#src/features/seed/infrastructure/generation/repository-inventory-server.js";

const operations = {
  "stock-availability": {
    owner: "api", method: "GET", path: "/api/v1/inventory/:sku/availability",
    source: "apps/api/src/modules/inventory/presentation/http/stock-availability.ts",
    routeExport: "stockAvailabilityPlugin",
  },
  "stock-reservation": {
    owner: "api", method: "POST", path: "/api/v1/inventory/reservations",
    source: "apps/api/src/modules/inventory/presentation/http/stock-reservation.ts",
    routeExport: "stockReservationPlugin",
  },
} as const;

function architecture(portsAndAdapters = true, portsAndAdaptersLayout?: "flat" | "directional") {
  const server = createServerArchitecture({ units: ["inventory"], portsAndAdapters, modules: { inventory: {
    storage: "memory", ...(portsAndAdaptersLayout ? { portsAndAdaptersLayout } : {}),
  } } });
  return {
    ...server,
    modules: { ...server.modules, inventory: { ...server.modules.inventory } },
    fastify: { ...createServerHttp(server), routes: [
      { kind: "business" as const, body: false, query: false, success: [], errors: [], file: "src/modules/inventory/presentation/http/stock-availability.ts", method: "GET" as const, url: operations["stock-availability"].path },
      { kind: "business" as const, body: false, query: false, success: [], errors: [], file: "src/modules/inventory/presentation/http/stock-reservation.ts", method: "POST" as const, url: operations["stock-reservation"].path },
    ] },
  };
}

const entryAt = (entries: ReturnType<typeof createInventoryServerEntries>, path: string) => entries.find((entry) => entry.path === path)!;

describe("repository inventory server entries", () => {
  it("renders declared routes, use case, private adapter, and composition for the selected layout", () => {
    const entries = createInventoryServerEntries({ root: "apps/api", architecture: architecture(true), operations });

    expect(entryAt(entries, operations["stock-availability"].source).content).toContain("StockAvailabilitySchema");
    expect(entryAt(entries, operations["stock-availability"].source).content).toContain("export async function stockAvailabilityPlugin");
    expect(entryAt(entries, operations["stock-availability"].source).content).toContain("options: { readStock:");
    expect(entryAt(entries, operations["stock-reservation"].source).content).toContain("export async function stockReservationPlugin");
    expect(entryAt(entries, operations["stock-availability"].source).content).toContain('"/api/v1/inventory/:sku/availability"');
    expect(entryAt(entries, operations["stock-reservation"].source).content).toContain("StockReservationRequestSchema");
    expect(entryAt(entries, operations["stock-reservation"].source).content).toContain("409: errorResponse");
    expect(entryAt(entries, "apps/api/src/modules/inventory/application/ports/stock-reservation-port.types.ts").content)
      .toContain("interface StockReservationPort");
    expect(entryAt(entries, "apps/api/src/modules/inventory/application/stock-reservation.ts").content)
      .toContain("reserveStock(available, requested)");
    expect(entryAt(entries, "apps/api/src/modules/inventory/infrastructure/adapters/in-memory-stock-adapter.ts").content)
      .toContain('new Map(Object.entries(initial))');
    const composition = entryAt(entries, "apps/api/src/modules/inventory/composition/fastify-plugin.ts").content;
    expect(composition).toContain('"SKU-001": 24');
    expect(composition).toContain("createStockReservationUseCase(stock)");
    expect(composition).toContain("app.register(stockAvailabilityPlugin, { readStock:");
    expect(composition).toContain("app.register(stockReservationPlugin, { reserve })");
    expect(composition).not.toContain("new Map");
    expect(entryAt(entries, "apps/api/src/modules/inventory/register-http.ts").content)
      .toContain('export { default } from "./composition/fastify-plugin.ts";');
    expect(entryAt(entries, "apps/api/src/modules/inventory/index.ts").content)
      .toContain("createStockReservationUseCase");
  });

  it("uses application and infrastructure layer roots when dedicated ports and adapters are disabled", () => {
    const entries = createInventoryServerEntries({ root: "apps/api", architecture: architecture(false), operations });

    expect(entryAt(entries, "apps/api/src/modules/inventory/application/stock-reservation-port.types.ts")).toBeDefined();
    expect(entryAt(entries, "apps/api/src/modules/inventory/infrastructure/in-memory-stock.ts")).toBeDefined();
    expect(entryAt(entries, "apps/api/src/modules/inventory/infrastructure/in-memory-stock.ts").content)
      .toContain('"../application/stock-reservation-port.types.ts"');
    expect(entryAt(entries, "apps/api/src/modules/inventory/composition/fastify-plugin.ts").content)
      .toContain('../infrastructure/in-memory-stock.ts');
  });

  it("puts the stock port and adapter under directional out boundaries and updates imports", () => {
    const entries = createInventoryServerEntries({ root: "apps/api", architecture: architecture(true, "directional"), operations });

    expect(entryAt(entries, "apps/api/src/modules/inventory/application/ports/out/stock-reservation-port.types.ts")).toBeDefined();
    expect(entryAt(entries, "apps/api/src/modules/inventory/infrastructure/adapters/out/in-memory-stock-adapter.ts").content)
      .toContain('from "../../../application/ports/out/stock-reservation-port.types.ts"');
    expect(entryAt(entries, "apps/api/src/modules/inventory/composition/fastify-plugin.ts").content)
      .toContain('../infrastructure/adapters/out/in-memory-stock-adapter.ts');
  });

  it("preserves configured runtime handlers in the inventory module facade", () => {
    const configured = architecture();
    configured.schedule = { ...createServerSchedule(configured), jobs: [{ id: "check", schedule: { everyMs: 1000 }, handler: { module: "inventory", export: "reconcileStock" } }] };
    configured.workers = { ...createServerWorkers(configured), consumers: [{ id: "reserve", queue: "orders", handler: { module: "inventory", export: "processReservation" } }] };
    const entries = createInventoryServerEntries({ root: "apps/api", architecture: configured, operations });
    const facade = entryAt(entries, "apps/api/src/modules/inventory/index.ts").content;

    expect(facade).toContain('export { runtimeHandler0 as reconcileStock } from "./application/runtime-handlers.ts";');
    expect(facade).toContain('export { runtimeHandler1 as processReservation } from "./application/runtime-handlers.ts";');
  });

  it("protects inventory routes when JWT is explicitly configured", () => {
    const configured = architecture();
    configured.fastify.options = { ...configured.fastify.options, jwt: { secretEnv: "JWT_SECRET" } };
    const composition = entryAt(createInventoryServerEntries({ root: "apps/api", architecture: configured, operations }),
      "apps/api/src/modules/inventory/composition/fastify-plugin.ts").content;

    expect(composition).toContain("authenticatedInventoryScope");
    expect(composition).toContain('scope.addHook("preHandler"');
    expect(composition).toContain("await request.jwtVerify()");
    expect(entryAt(createInventoryServerEntries({ root: "apps/api", architecture: configured, operations }),
      operations["stock-availability"].source).content).toContain("401: errorResponse");
  });

  it("rejects PostgreSQL declarations because the stock example only generates memory storage", () => {
    const configured = architecture();
    configured.modules.inventory.storage = "postgres";

    expect(() => createInventoryServerEntries({ root: "apps/api", architecture: configured, operations }))
      .toThrow(/requires memory storage/);
  });

  it("rejects runtime handler names that collide with inventory public exports", () => {
    const configured = architecture();
    configured.schedule = { ...createServerSchedule(configured), jobs: [{ id: "check", schedule: { everyMs: 1000 }, handler: { module: "inventory", export: "createStockReservationUseCase" } }] };

    expect(() => createInventoryServerEntries({ root: "apps/api", architecture: configured, operations }))
      .toThrow(/conflicts with an inventory public export/);
  });

  it("does not render a partial integration and requires declared Fastify routes", () => {
    expect(createInventoryServerEntries({ root: "apps/api", architecture: architecture(), operations: {} })).toEqual([]);
    expect(() => createInventoryServerEntries({ root: "apps/api", architecture: architecture(), operations: {
      "stock-availability": operations["stock-availability"],
    } })).toThrow(/requires both/);
    const invalid = architecture();
    invalid.fastify.routes = [];
    expect(() => createInventoryServerEntries({ root: "apps/api", architecture: invalid, operations })).toThrow(/no matching Fastify route/);
  });
});
