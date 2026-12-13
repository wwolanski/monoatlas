import { seedRuntimeCatalog as runtimeCatalog } from "#src/features/architecture/catalogs.js";
import { clientTestingCatalog } from "#src/features/architecture/index.js";
import type { Transport, RenderedEntry } from "#src/features/seed/infrastructure/generation/generation-model.js";

interface InventoryTestEntry {
  kind: "file";
  path: string;
  nodeId: string;
  owner: string;
  module: string;
  role: string;
  contentKind: "example";
  technical: boolean;
  content: string;
  reason: { code: string; message: string; };
  description: string;
}

/** Generate Fastify.inject coverage for the memory-backed stock reservation routes. */
function createInventoryReservationTestSource(publicEntry: string) {
  return `/*
 * @scenario-id inventory-stock-api
 * @targets application:api
 * @scenario API odczytuje stan magazynu i rezerwuje dostępne sztuki.
 * @flow Stan początkowy → odczyt → rezerwacja → ponowny odczyt.
 * @expect API zwraca kontrakt stanu, odrzuca błędne żądania i nie zmienia stanu po konflikcie.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { buildApp } from "../../src/app/assembly/build-app.ts";
import { createStockReservationUseCase, type StockReservationPort } from ${JSON.stringify("../../" + publicEntry)};

test("a missing SKU never triggers a stock update", () => {
  const missingStock: StockReservationPort = {
    getAvailableStock() { return undefined; },
    saveAvailableStock() { assert.fail("Unexpected stock update"); },
  };
  const reserve = createStockReservationUseCase(missingStock);
  assert.equal(reserve("UNKNOWN", 1), undefined);
});

test("reads the seeded stock quantity", async () => {
  const app = buildApp();
  try {
    const response = await app.inject({ method: "GET", url: "/api/v1/inventory/SKU-001/availability" });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { sku: "SKU-001", available: 24 });
  } finally {
    await app.close();
  }
});

test("reserves stock and returns the reduced availability", async () => {
  const app = buildApp();
  try {
    const reservation = await app.inject({ method: "POST", url: "/api/v1/inventory/reservations",
      payload: { sku: "SKU-001", quantity: 4 } });
    assert.equal(reservation.statusCode, 200);
    assert.deepEqual(reservation.json(), { sku: "SKU-001", reserved: 4, available: 20 });
    const availability = await app.inject({ method: "GET", url: "/api/v1/inventory/SKU-001/availability" });
    assert.deepEqual(availability.json(), { sku: "SKU-001", available: 20 });
  } finally {
    await app.close();
  }
});

test("rejects overselling without changing available stock", async () => {
  const app = buildApp();
  try {
    const rejected = await app.inject({ method: "POST", url: "/api/v1/inventory/reservations",
      payload: { sku: "SKU-001", quantity: 25 } });
    assert.equal(rejected.statusCode, 409);
    const availability = await app.inject({ method: "GET", url: "/api/v1/inventory/SKU-001/availability" });
    assert.deepEqual(availability.json(), { sku: "SKU-001", available: 24 });
  } finally {
    await app.close();
  }
});

test("rejects invalid quantities and unknown SKUs", async () => {
  const app = buildApp();
  try {
    const invalid = await app.inject({ method: "POST", url: "/api/v1/inventory/reservations",
      payload: { sku: "SKU-001", quantity: 0 } });
    assert.equal(invalid.statusCode, 400);
    const unknownAvailability = await app.inject({ method: "GET", url: "/api/v1/inventory/UNKNOWN/availability" });
    assert.equal(unknownAvailability.statusCode, 404);
    const unknownReservation = await app.inject({ method: "POST", url: "/api/v1/inventory/reservations",
      payload: { sku: "UNKNOWN", quantity: 1 } });
    assert.equal(unknownReservation.statusCode, 404);
  } finally {
    await app.close();
  }
});
`;
}

/** Generate the API-owned integration file used by the stock example. */
export function createInventoryReservationTestEntry({ root, publicEntry = "src/modules/inventory/index.ts" }: { root: string; publicEntry?: string }): InventoryTestEntry {
  return {
    kind: "file",
    path: `${root}/tests/integration/stock-reservation.integration.test.ts`,
    nodeId: "testing.stock-reservation-api",
    owner: "api",
    module: "tests",
    role: "tests",
    contentKind: "example",
    technical: false,
    content: createInventoryReservationTestSource(publicEntry),
    reason: { code: "inventory-api-test", message: "Checks the declared inventory API operations." },
    description: "Fastify.inject checks for the stock availability and reservation routes.",
  };
}

/** Add browser coverage and its two real web servers to the POS client owner. */
export function createInventoryReservationE2EEntries(
  { root, clientWorkspaceName, apiWorkspaceName, manifestEntry, transport, corsOrigin }: {
    root: string;
    clientWorkspaceName: string;
    apiWorkspaceName: string;
    manifestEntry: Pick<RenderedEntry, "path" | "content"> | undefined;
    transport: Transport;
    corsOrigin?: { value?: string; env?: string };
  },
): [Pick<InventoryTestEntry, "path" | "content">, InventoryTestEntry, InventoryTestEntry] {
  if (typeof root !== "string" || !root || typeof clientWorkspaceName !== "string" || !clientWorkspaceName ||
      typeof apiWorkspaceName !== "string" || !apiWorkspaceName || !transport ||
      !["proxy", "cors"].includes(transport.mode)) {
    throw new TypeError("Inventory browser testing requires the client root and both workspace names.");
  }
  const apiOrigin = "http://127.0.0.1:43129";
  let clientOrigin = "http://127.0.0.1:45173";
  let clientPort = "45173";
  const apiEnvironment: Record<string, string> = { HOST: "127.0.0.1", PORT: "43129" };
  const clientEnvironment: Record<string, string> = { CLIENT_PORT: clientPort };
  if (corsOrigin !== undefined) {
    if (!corsOrigin || typeof corsOrigin !== "object") {
      throw new TypeError("Inventory browser testing requires the API's declared CORS origin.");
    }
    if (typeof corsOrigin.env === "string") {
      apiEnvironment[corsOrigin.env] = clientOrigin;
    } else if (typeof corsOrigin.value === "string") {
      let parsed;
      try { parsed = new URL(corsOrigin.value); } catch { throw new TypeError("The Inventory browser test cannot resolve the declared CORS origin."); }
      if (parsed.protocol !== "http:" || parsed.origin !== corsOrigin.value ||
          !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) || !parsed.port) {
        throw new TypeError("The Inventory browser test supports literal CORS origins only when they use HTTP, a loopback host, and an explicit port.");
      }
      clientOrigin = parsed.origin;
      clientPort = parsed.port;
      clientEnvironment.CLIENT_PORT = clientPort;
    } else {
      throw new TypeError("The Inventory browser test requires a literal CORS origin or named CORS environment key.");
    }
  }
  if (transport.mode === "proxy") {
    clientEnvironment.API_PROXY_TARGET = apiOrigin;
  } else {
    if (!corsOrigin) {
      throw new TypeError("Direct Inventory browser testing requires the API's declared CORS origin.");
    }
    clientEnvironment.VITE_API_URL = apiOrigin;
  }
  const configPath = `${root}/playwright.config.js`;
  const testPath = `${root}/tests/e2e/stock-reservation.e2e.test.ts`;
  if (manifestEntry?.content === undefined) {
    throw new TypeError("Inventory browser testing requires a generated client package.json.");
  }
  const manifest: unknown = JSON.parse(manifestEntry.content);
  if (!manifest || typeof manifest !== "object" ||
      !("devDependencies" in manifest) || !manifest.devDependencies || typeof manifest.devDependencies !== "object" ||
      !("scripts" in manifest) || !manifest.scripts || typeof manifest.scripts !== "object") {
    throw new TypeError("Inventory browser testing requires package scripts and development dependencies.");
  }
  Object.assign(manifest.devDependencies, { "@playwright/test": runtimeCatalog["react-vite"].devDependencies["@playwright/test"] });
  Object.assign(manifest.scripts, { "test:e2e": clientTestingCatalog.commands.e2e });
  return [
    { ...manifestEntry, content: JSON.stringify(manifest, null, 2) + "\n" },
    {
      reason: { code: "inventory-browser-config", message: "Starts the client and API for the browser test." },
      kind: "file", path: configPath, nodeId: "testing.stock-reservation.playwright-config", owner: "client",
      module: "tests", role: "tests", contentKind: "example", technical: true,
      content: `import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  use: { baseURL: ${JSON.stringify(clientOrigin)}, browserName: "chromium" },
  webServer: [
    { command: "npm run dev --workspace ${apiWorkspaceName}", url: "http://127.0.0.1:43129/health",
      reuseExistingServer: false, env: ${JSON.stringify(apiEnvironment)} },
    { command: "npm run dev --workspace ${clientWorkspaceName} -- --host 127.0.0.1 --port ${clientPort} --strictPort",
      url: ${JSON.stringify(clientOrigin)}, reuseExistingServer: false,
      env: ${JSON.stringify(clientEnvironment)} },
  ],
});
`,
      description: "Starts the generated API and client on dedicated ports for the stock browser journey.",
    },
    {
      reason: { code: "inventory-browser-test", message: "Exercises stock reservations from the React client." },
      kind: "file", path: testPath, nodeId: "testing.stock-reservation.browser", owner: "client",
      module: "tests", role: "tests", contentKind: "example", technical: false,
      content: `/*
 * @scenario-id inventory-stock-browser
 * @targets application:client
 * @scenario Przeglądarka pobiera stan z API, rezerwuje sztuki i po odświeżeniu widzi saldo serwera.
 * @flow GET dostępności → POST rezerwacji → GET po przeładowaniu.
 * @expect Odpowiedzi HTTP i widok pokazują przejście z 24 do 20 sztuk.
 */
import { expect, test } from "@playwright/test";

test("reads and reserves stock through the API", async ({ page }) => {
  const initialAvailabilityPromise = page.waitForResponse((response) =>
    response.url().includes("/api/v1/inventory/SKU-001/availability") && response.request().method() === "GET");
  await page.goto("/");
  const initialAvailability = await initialAvailabilityPromise;
  expect(initialAvailability.status()).toBe(200);
  expect(await initialAvailability.json()).toEqual({ sku: "SKU-001", available: 24 });
  const inventory = page.getByRole("region", { name: "Inventory", exact: true });
  await expect(inventory.getByRole("heading", { name: "Inventory", exact: true })).toBeVisible();
  await expect(inventory.getByRole("status")).toContainText("SKU-001: 24 available");

  await page.getByLabel("Quantity to reserve").fill("4");
  const reservationPromise = page.waitForResponse((response) =>
    response.url().includes("/api/v1/inventory/reservations") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Reserve stock", exact: true }).click();
  const reservation = await reservationPromise;
  expect(reservation.status()).toBe(200);
  expect(await reservation.json()).toEqual({ sku: "SKU-001", reserved: 4, available: 20 });
  await expect(inventory.getByRole("status")).toContainText("4 units reserved. 20 remain.");
  await expect(inventory.getByRole("status")).toContainText("SKU-001: 20 available");

  const refreshedAvailabilityPromise = page.waitForResponse((response) =>
    response.url().includes("/api/v1/inventory/SKU-001/availability") && response.request().method() === "GET");
  await page.reload();
  const refreshedAvailability = await refreshedAvailabilityPromise;
  expect(refreshedAvailability.status()).toBe(200);
  expect(await refreshedAvailability.json()).toEqual({ sku: "SKU-001", available: 20 });
  await expect(inventory.getByRole("status")).toContainText("SKU-001: 20 available");
});
`,
      description: "Verifies real inventory API reads, reservation and server state after reload.",
    },
  ];
}
