import { describe, expect, it } from "vitest";

import { portsAndAdaptersText } from "#cli/presentation/ports-and-adapters.js";

describe("ports and adapters graph text", () => {
  it("renders the shared graph without treating declarations as execution evidence", () => {
    const lines = portsAndAdaptersText("Recognized relations under target assessment", {
      apiVersion: "monoatlas.ports-and-adapters/v1",
      status: "observed",
      boundaries: [{ owner: "orders", path: "src/features/orders/infrastructure/adapters", responsibility: "outbound-adapter", provenance: [] }],
      symbols: [
        { id: "orders:adapter#makeAdapter", owner: "orders", file: "src/features/orders/infrastructure/adapters/order.ts", name: "makeAdapter", responsibilities: ["outbound-adapter"] },
        { id: "orders:port#OrderPort", owner: "orders", file: "src/features/orders/application/ports/order.ts", name: "OrderPort", responsibilities: ["outbound-port"] },
      ],
      relations: [{ kind: "implementation", source: "orders:adapter#makeAdapter", target: "orders:port#OrderPort",
        recognition: "recognized", provenance: "type-declaration", location: { file: "src/features/orders/infrastructure/adapters/order.ts" } }],
      bindings: [{ owner: "orders", composition: "orders:composition#configureOrders", operation: "orders:application#createOrder",
        parameter: 0, dependency: "store", ports: ["orders:port#OrderPort"],
        location: { file: "src/features/orders/composition/orders.ts", line: 18, column: 25 }, status: "bound",
        candidates: [{ kind: "adapter", symbolId: "orders:adapter#makeAdapter", location: { file: "src/features/orders/composition/orders.ts", line: 18, column: 34 } }] }],
      adapterPoints: [{ file: "src/features/orders/infrastructure/adapters/order.ts", name: "makeAdapter", status: "declared", ports: ["orders:port#OrderPort"], reason: "explicit type" }],
      unknown: [{ code: "dynamic-composition", reason: "computed registration" }],
    });

    expect(lines[0]).toBe("Recognized relations under target assessment: observed");
    expect(lines).toContain("  Relation: implementation src/features/orders/infrastructure/adapters/order.ts#makeAdapter -> src/features/orders/application/ports/order.ts#OrderPort (recognized; type-declaration; src/features/orders/infrastructure/adapters/order.ts)");
    expect(lines).toContain("  Port binding: bound orders:composition#configureOrders -> orders:application#createOrder store [ports: src/features/orders/application/ports/order.ts#OrderPort; src/features/orders/composition/orders.ts:18:25]");
    expect(lines).toContain("    Candidate: adapter src/features/orders/infrastructure/adapters/order.ts#makeAdapter [src/features/orders/composition/orders.ts:18:34]");
    expect(lines).toContain("  Adapter point: src/features/orders/infrastructure/adapters/order.ts#makeAdapter (declared; ports: orders:port#OrderPort; explicit type)");
    expect(lines.some((line) => line.includes("dynamic-composition"))).toBe(true);
  });
});
