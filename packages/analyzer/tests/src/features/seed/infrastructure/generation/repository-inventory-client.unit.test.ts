import { describe, expect, it } from "vitest";

import { createInventoryClientEntries } from "#src/features/seed/infrastructure/generation/repository-inventory-client.js";

const operations = {
  "stock-availability": { owner: "api", method: "GET", path: "/api/v1/inventory/:sku/availability", routeExport: "stockAvailabilityPlugin" },
  "stock-reservation": { owner: "api", method: "POST", path: "/api/v1/inventory/reservations", routeExport: "stockReservationPlugin" },
} as const;

function entries() {
  return [
    { kind: "file", nodeId: "feature.example.inventory-reservation.adapter", owner: "inventory", path: "apps/client/src/features/inventory/infrastructure/api/_memory-stock-reservation.example.ts", content: "" },
    { kind: "file", nodeId: "feature.example.inventory-reservation.port", owner: "inventory", path: "apps/client/src/features/inventory/application/ports/stock-reservation-port.types.ts", content: "" },
    { kind: "file", nodeId: "feature.example.inventory-reservation.use-case", owner: "inventory", path: "apps/client/src/features/inventory/application/stock-reservation.example.ts", content: "" },
    { kind: "file", nodeId: "feature.example.inventory-reservation.composition", owner: "inventory", path: "apps/client/src/features/inventory/composition/stock-reservation.example.tsx", content: "" },
    { kind: "file", nodeId: "feature.example.inventory-reservation.ui", owner: "inventory", path: "apps/client/src/features/inventory/ui/components/stock-reservation.example.tsx", content: "" },
    { kind: "file", nodeId: "feature.public-entry", owner: "inventory", path: "apps/client/src/features/inventory/index.ts", content: "" },
    { kind: "file", nodeId: "repository.app-main", owner: "repository", path: "apps/client/src/app/main.ts", content: 'import { createRoot } from "react-dom/client";\n' },
  ];
}

function generate(mode: "proxy" | "cors") {
  return createInventoryClientEntries({ root: "apps/client", entries: entries(), operations,
    contractsPackage: "@example/contracts", transport: { api: "api", mode } });
}

describe("repository inventory client entries", () => {
  it("keeps proxy requests relative to the Vite development server", () => {
    const generated = generate("proxy");
    const transport = generated.find(({ path }) => path.endsWith("/http/client.ts"));
    const adapter = generated.find(({ path }) => path.endsWith("_http-stock-reservation-adapter.example.ts"));

    expect(transport!.content).toContain("const url = path;");
    expect(transport!.content).not.toContain("VITE_API_URL");
    expect(adapter!.content).toContain('"/api/v1/inventory/reservations"');
  });

  it("uses VITE_API_URL for direct CORS requests", () => {
    const generated = generate("cors");
    const transport = generated.find(({ path }) => path.endsWith("/http/client.ts"));

    expect(transport!.content).toContain("import.meta.env.VITE_API_URL");
    expect(transport!.content).toContain("new URL(path, apiBaseUrl).toString()");
    expect(transport!.content).toContain("VITE_API_URL is required for direct inventory transport.");
    expect(transport!.content).not.toContain("const url = path;");
  });

  it("requires transport to target the declared stock API", () => {
    expect(() => createInventoryClientEntries({ root: "apps/client", entries: entries(), operations,
      contractsPackage: "@example/contracts" })).toThrow(/explicit proxy or CORS transport/);
    expect(() => createInventoryClientEntries({ root: "apps/client", entries: entries(), operations,
      contractsPackage: "@example/contracts", transport: { api: "other", mode: "proxy" } })).toThrow(/explicit proxy or CORS transport/);
  });
});
