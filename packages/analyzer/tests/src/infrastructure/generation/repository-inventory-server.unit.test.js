import { describe, expect, it } from "vitest";

import { createServerArchitecture } from "#src/domain/architecture/server-architecture.js";
import { createInventoryServerEntries } from "#src/infrastructure/generation/repository-inventory-server.js";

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
};

function architecture(portsAndAdapters = true) {
  return {
    ...createServerArchitecture({ units: ["inventory"], portsAndAdapters }),
    fastify: { routes: [
      { file: "src/modules/inventory/presentation/http/stock-availability.ts", method: "GET", url: operations["stock-availability"].path },
      { file: "src/modules/inventory/presentation/http/stock-reservation.ts", method: "POST", url: operations["stock-reservation"].path },
    ] },
  };
}

const entryAt = (entries, path) => entries.find((entry) => entry.path === path);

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
    expect(entryAt(entries, "apps/api/src/modules/inventory/infrastructure/adapters/in-memory-stock.ts").content)
      .toContain('new Map(Object.entries(initial))');
    const composition = entryAt(entries, "apps/api/src/modules/inventory/composition/fastify-plugin.ts").content;
    expect(composition).toContain('"SKU-001": 24');
    expect(composition).toContain("createStockReservationUseCase(stock)");
    expect(composition).toContain("app.register(stockAvailabilityPlugin, { readStock:");
    expect(composition).toContain("app.register(stockReservationPlugin, { reserve })");
    expect(composition).not.toContain("new Map");
    expect(entryAt(entries, "apps/api/src/modules/inventory/index.ts").content)
      .toContain('export { default } from "./composition/fastify-plugin.ts";');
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
