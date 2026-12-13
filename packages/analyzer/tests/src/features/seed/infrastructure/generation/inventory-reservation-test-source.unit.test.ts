import { describe, expect, it } from "vitest";

import { createInventoryReservationE2EEntries, createInventoryReservationTestEntry } from "#src/features/seed/infrastructure/generation/inventory-reservation-test-source.js";

describe("inventory reservation test source", () => {
  it("generates owner-tagged Fastify integration coverage for the stock contract", () => {
    const entry = createInventoryReservationTestEntry({ root: "apps/api" });
    expect(entry).toMatchObject({
      path: "apps/api/tests/integration/stock-reservation.integration.test.ts",
      owner: "api",
      contentKind: "example",
    });
    expect(entry.content).toContain('@scenario-id inventory-stock-api');
    expect(entry.content).toContain('method: "GET", url: "/api/v1/inventory/SKU-001/availability"');
    expect(entry.content).toContain('method: "POST", url: "/api/v1/inventory/reservations"');
    expect(entry.content).toContain("rejected.statusCode, 409");
    expect(entry.content).toContain("invalid.statusCode, 400");
    expect(entry.content).toContain("unknownAvailability.statusCode, 404");
  });

  it("rejects browser coverage without a generated client manifest", () => {
    expect(() => createInventoryReservationE2EEntries({
      manifestEntry: undefined, root: "apps/client",
      clientWorkspaceName: "@monoatlas/client", apiWorkspaceName: "@monoatlas/api",
      transport: { api: "api", mode: "proxy" },
    })).toThrow(/generated client package\.json/);
  });

  it("generates a real API-backed browser flow on dedicated ports", () => {
    const [manifest, config, test] = createInventoryReservationE2EEntries({
      manifestEntry: { path: "package.json", content: JSON.stringify({ scripts: {}, devDependencies: {} }) },
      root: "apps/client", clientWorkspaceName: "@monoatlas/client", apiWorkspaceName: "@monoatlas/api",
      transport: { api: "api", mode: "proxy" },
    });
    expect(JSON.parse(manifest.content)).toMatchObject({ scripts: { "test:e2e": "playwright test" }, devDependencies: { "@playwright/test": expect.any(String) } });
    expect(config.path).toBe("apps/client/playwright.config.js");
    expect(config.content).toContain('"PORT":"43129"');
    expect(config.content).toContain('"API_PROXY_TARGET":"http://127.0.0.1:43129"');
    expect(config.content).toContain('"CLIENT_PORT":"45173"');
    expect(test.path).toBe("apps/client/tests/e2e/stock-reservation.e2e.test.ts");
    expect(test.content).toContain("initialAvailability.json()");
    expect(test.content).toContain("reservation.json()");
    expect(test.content).toContain("await page.reload()");
    expect(test.content).toContain('getByRole("region", { name: "Inventory", exact: true })');
  });

  it("sets the direct API URL and the declared CORS environment key for browser tests", () => {
    const [, config] = createInventoryReservationE2EEntries({
      manifestEntry: { path: "package.json", content: JSON.stringify({ scripts: {}, devDependencies: {} }) },
      root: "apps/client", clientWorkspaceName: "@monoatlas/client", apiWorkspaceName: "@monoatlas/api",
      transport: { api: "api", mode: "cors" }, corsOrigin: { env: "WEB_ORIGIN" },
    });

    expect(config.content).toContain('baseURL: "http://127.0.0.1:45173"');
    expect(config.content).toContain('"WEB_ORIGIN":"http://127.0.0.1:45173"');
    expect(config.content).toContain('"VITE_API_URL":"http://127.0.0.1:43129"');
    expect(config.content).not.toContain("API_PROXY_TARGET");
  });

  it("keeps Vite proxy mode while supplying the declared CORS environment value to the API", () => {
    const [, config] = createInventoryReservationE2EEntries({
      manifestEntry: { path: "package.json", content: JSON.stringify({ scripts: {}, devDependencies: {} }) },
      root: "apps/client", clientWorkspaceName: "@monoatlas/client", apiWorkspaceName: "@monoatlas/api",
      transport: { api: "api", mode: "proxy" }, corsOrigin: { env: "WEB_ORIGIN" },
    });

    expect(config.content).toContain('"WEB_ORIGIN":"http://127.0.0.1:45173"');
    expect(config.content).toContain('"API_PROXY_TARGET":"http://127.0.0.1:43129"');
    expect(config.content).not.toContain("VITE_API_URL");
  });

  it("runs direct browser tests on the declared literal loopback CORS origin", () => {
    const [, config] = createInventoryReservationE2EEntries({
      manifestEntry: { path: "package.json", content: JSON.stringify({ scripts: {}, devDependencies: {} }) },
      root: "apps/client", clientWorkspaceName: "@monoatlas/client", apiWorkspaceName: "@monoatlas/api",
      transport: { api: "api", mode: "cors" }, corsOrigin: { value: "http://localhost:4173" },
    });

    expect(config.content).toContain('baseURL: "http://localhost:4173"');
    expect(config.content).toContain("--port 4173 --strictPort");
    expect(config.content).toContain('"VITE_API_URL":"http://127.0.0.1:43129"');
  });
});
