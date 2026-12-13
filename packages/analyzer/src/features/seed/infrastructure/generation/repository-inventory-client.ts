import type { Transport, Operations, RenderedEntry } from "#src/features/seed/infrastructure/generation/generation-model.js";
import { renderSeedModuleImports } from "#src/features/seed/infrastructure/generation/seed-import-order.js";

interface EntryOptions { owner?: string; nodeId?: string; module?: string; role?: string; technical?: boolean }

const availabilityPath = "/api/v1/inventory/:sku/availability";
const reservationPath = "/api/v1/inventory/reservations";

const tagged = (path: string, content: string, { owner = "inventory", module, role, technical = false }: EntryOptions = {}) => ({
  kind: "file", path, content, owner, module, role, technical, contentKind: "example", required: false,
  presence: "optional", exampleSet: "inventory-reservation",
  reason: { code: "selected-example", message: "Inventory client adapter connected to the declared stock API contract." },
});

function transportSource(mode: string) {
  const target = mode === "cors" ? `const apiBaseUrl = import.meta.env.VITE_API_URL;
  if (typeof apiBaseUrl !== "string" || apiBaseUrl.length === 0) {
    throw new TypeError("VITE_API_URL is required for direct inventory transport.");
  }
  const url = new URL(path, apiBaseUrl).toString();` : "const url = path;";
  return `export async function fetchJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
  ${target}
  const response = await fetch(url, { ...options, headers });
  if (!response.ok) {
    const failure = await response.json().catch(() => null) as { message?: string } | null;
    throw new Error(failure?.message ?? "Request failed with status " + response.status + ".");
  }
  return await response.json() as T;
}
`;
}

function clientUiSource() {
  return `import { useState, type FormEvent, type ReactElement } from "react";

export function StockReservationExample({ sku, available, onReserve }: {
  sku: string;
  available: number;
  onReserve: (quantity: number) => number | Promise<number>;
}): ReactElement {
  const [requested, setRequested] = useState(1);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setPending(true);
    setNotice("");
    try {
      const remaining = await onReserve(requested);
      setNotice(requested + " units reserved. " + remaining + " remain.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Reservation failed.");
    } finally {
      setPending(false);
    }
  };

  return <form onSubmit={(event) => { void submit(event); }}>
    <p role="status">{sku}: {available} available{notice ? ". " + notice : ""}</p>
    <label>Quantity to reserve <input type="number" min={1} max={available} value={requested} onChange={(event) => setRequested(Number(event.currentTarget.value))} /></label>
    <button type="submit" disabled={available === 0 || pending}>{pending ? "Reserving…" : "Reserve stock"}</button>
  </form>;
}
`;
}

function portSource(contractsPackage: string) {
  return `import type { StockAvailability, StockReservationRequest, StockReservationResult } from ${JSON.stringify(contractsPackage)};

export interface StockReservationPort {
  getAvailableStock(sku: string): Promise<StockAvailability>;
  reserveStock(request: StockReservationRequest): Promise<StockReservationResult>;
}
`;
}

function useCaseSource(portSpecifier: string | null, contractsPackage: string) {
  const imports = renderSeedModuleImports([
    `import type { StockReservationPort } from ${JSON.stringify(portSpecifier)};`,
  ]) + `\n\nimport type { StockAvailability, StockReservationResult } from ${JSON.stringify(contractsPackage)};`;
  return `${imports}

interface StockReservationUseCase {
  getAvailableStock(sku: string): Promise<StockAvailability>;
  reserveStock(sku: string, quantity: number): Promise<StockReservationResult>;
}

export function createStockReservationUseCase(stock: StockReservationPort): StockReservationUseCase {
  return {
    getAvailableStock: (sku: string) => stock.getAvailableStock(sku),
    reserveStock: (sku: string, quantity: number) => stock.reserveStock({ sku, quantity }),
  };
}
`;
}

function adapterSource(contractsPackage: string, transportSpecifier: string, portSpecifier: string | null) {
  const imports = renderSeedModuleImports([
    `import { fetchJson } from ${JSON.stringify(transportSpecifier)};`,
    ...(portSpecifier ? [`import type { StockReservationPort } from ${JSON.stringify(portSpecifier)};`] : []),
  ]) + `\n\nimport type { StockAvailability, StockReservationRequest, StockReservationResult } from ${JSON.stringify(contractsPackage)};`;
  return `${imports}

${portSpecifier ? "" : `interface StockReservationPort {
  getAvailableStock(sku: string): Promise<StockAvailability>;
  reserveStock(request: StockReservationRequest): Promise<StockReservationResult>;
}
`}

const availabilityUrl = (sku: string) => "/api/v1/inventory/" + encodeURIComponent(sku) + "/availability";
const reservationUrl = "/api/v1/inventory/reservations";

export function createHttpStockReservationAdapter(): StockReservationPort {
  return {
    getAvailableStock: (sku) => fetchJson<StockAvailability>(availabilityUrl(sku)),
    reserveStock: (request: StockReservationRequest) => fetchJson<StockReservationResult>(reservationUrl, {
      method: "POST", body: JSON.stringify(request),
    }),
  };
}
`;
}

function findNode(entries: readonly RenderedEntry[], nodeId: string, owner: string = "inventory") {
  return entries.find((entry) => entry.nodeId === nodeId && entry.owner === owner);
}

function repositoryCompositionSource(
  { contractsPackage, useCaseSpecifier, adapterSpecifier, uiSpecifier }: { contractsPackage: string; useCaseSpecifier: string; adapterSpecifier: string; uiSpecifier: string },
) {
  const adapterCall = useCaseSpecifier
    ? `const inventory = useMemo(() => createStockReservationUseCase(createHttpStockReservationAdapter()), []);`
    : `const inventory = useMemo(() => createHttpStockReservationAdapter(), []);`;
  const reserve = useCaseSpecifier
    ? `inventory.reserveStock("SKU-001", quantity)` : `inventory.reserveStock({ sku: "SKU-001", quantity })`;
  const imports = renderSeedModuleImports([
    `import { useEffect, useMemo, useState, type ReactElement } from "react";`,
    `import { createHttpStockReservationAdapter } from ${JSON.stringify(adapterSpecifier)};`,
    ...(useCaseSpecifier ? [`import { createStockReservationUseCase } from ${JSON.stringify(useCaseSpecifier)};`] : []),
    `import { StockReservationExample } from ${JSON.stringify(uiSpecifier)};`,
  ]) + `\n\nimport type { StockAvailability } from ${JSON.stringify(contractsPackage)};`;
  return `${imports}

export function StockReservationScreen(): ReactElement {
  ${adapterCall}
  const [stock, setStock] = useState<StockAvailability | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void inventory.getAvailableStock("SKU-001").then((result) => { if (active) setStock(result); })
      .catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : "Unable to load inventory."); });
    return () => { active = false; };
  }, [inventory]);

  const reserve = async (quantity: number): Promise<number> => {
    const result = await ${reserve};
    setStock({ sku: result.sku, available: result.available });
    return result.available;
  };

  return <section aria-labelledby="inventory-title">
    <h2 id="inventory-title">Inventory</h2>
    {error ? <p role="alert">{error}</p> : stock === null
      ? <p role="status">Loading inventory…</p>
      : <StockReservationExample sku={stock.sku} available={stock.available} onReserve={reserve} />}
  </section>;
}
`;
}

function featureEntry(path: string, content: string, { nodeId, module, role, technical = false }: EntryOptions = {}) {
  return {
    ...tagged(path, content, { owner: "inventory", module, role, technical }),
    nodeId: nodeId ?? `feature.system-inventory.${path.split("/").at(-1)!.replace(/[^a-zA-Z0-9-]/g, "-")}`,
    reason: { code: "system-operation", message: "Generated from the declared inventory contract and operation." },
    provenance: [{ kind: "system-operation", id: "stock-reservation", owner: "inventory", scope: "feature", source: "declaration" }],
  };
}

/** Connect the inventory feature through the transport selected by its repository architecture. */
export function createInventoryClientEntries(
  { root, entries, operations, contractsPackage, transport: transportConfig }: { root: string; entries: readonly RenderedEntry[]; operations: Readonly<Record<string, Omit<Operations[string], "source">>>; contractsPackage: string; transport?: Transport },
): RenderedEntry[] {
  const availability = operations?.["stock-availability"];
  const reservation = operations?.["stock-reservation"];
  if (!availability || !reservation || availability.method !== "GET" || availability.path !== availabilityPath ||
      availability.routeExport !== "stockAvailabilityPlugin" || reservation.method !== "POST" ||
      reservation.path !== reservationPath || reservation.routeExport !== "stockReservationPlugin") {
    throw new TypeError("The inventory client requires the declared stock availability GET and reservation POST operations.");
  }
  if (!transportConfig || transportConfig.api !== reservation.owner || !["proxy", "cors"].includes(transportConfig.mode)) {
    throw new TypeError("The inventory client requires an explicit proxy or CORS transport targeting its declared API.");
  }
  const adapterPath = findNode(entries, "feature.example.inventory-reservation.adapter");
  const portPath = findNode(entries, "feature.example.inventory-reservation.port");
  const useCasePath = findNode(entries, "feature.example.inventory-reservation.use-case");
  const compositionPath = findNode(entries, "feature.example.inventory-reservation.composition");
  const uiPath = findNode(entries, "feature.example.inventory-reservation.ui");
  const hasPortsAndAdapters = adapterPath && portPath && useCasePath && compositionPath && uiPath;
  const publicEntry = findNode(entries, "feature.public-entry");
  const main = findNode(entries, "repository.app-main", "repository");
  if (!publicEntry || !main) {
    const missing = [!publicEntry && "public-entry", !main && "application entry"]
      .filter(Boolean).join(", ");
    throw new TypeError(`The inventory feature needs its architecture nodes: ${missing}.`);
  }
  const featureRoot = publicEntry.path.replace(/\/index\.[cm]?[jt]sx?$/, "");
  const compositionDirectory = findNode(entries, "feature.composition") ?? { path: `${featureRoot}/composition` };
  const uiDirectory = findNode(entries, "feature.ui-components") ?? { path: `${featureRoot}/ui/components` };
  const infrastructure = findNode(entries, "feature.backend-integration.infrastructure.api") ??
    findNode(entries, "feature.infrastructure.api") ?? { path: `${featureRoot}/infrastructure/api` };

  const transport = findNode(entries, "transport.shared-http-client", "repository") ?? findNode(entries, "feature.http-client");
  const output = new Map(entries.map((entry) => [entry.path, entry]));
  const transportPath = transport?.path ?? `${infrastructure.path}/http/client.ts`;
  const transportEntry = transport ? { ...transport, content: transportSource(transportConfig.mode) } : featureEntry(transportPath,
    transportSource(transportConfig.mode), { owner: "inventory", module: "transport", role: "infrastructure", technical: true });
  output.set(transportEntry.path, transportEntry);
  const transportSpecifier = `@/${transportEntry.path.slice(`${root}/src/`.length).replace(/\.tsx?$/, ".js")}`;

  let adapterEntry;
  let portSpecifier = "";
  let useCaseSpecifier = "";
  let uiEntry;
  let compositionEntry;
  if (hasPortsAndAdapters) {
    portSpecifier = `@/${portPath.path.slice(`${root}/src/`.length).replace(/\.tsx?$/, ".js")}`;
    useCaseSpecifier = `@/${useCasePath.path.slice(`${root}/src/`.length).replace(/\.tsx?$/, ".js")}`;
    adapterEntry = { ...adapterPath,
      path: `${adapterPath.path.slice(0, adapterPath.path.lastIndexOf("/"))}/_http-stock-reservation-adapter.example.ts`,
      description: "Feature-owned HTTP adapter implementing the stock reservation port.",
      content: adapterSource(contractsPackage, transportSpecifier, portSpecifier),
    };
    output.delete(adapterPath.path);
    output.set(portPath.path, { ...portPath, content: portSource(contractsPackage) });
    output.set(useCasePath.path, { ...useCasePath, content: useCaseSource(portSpecifier, contractsPackage) });
    uiEntry = { ...uiPath, content: clientUiSource() };
    compositionEntry = { ...compositionPath };
  } else {
    adapterEntry = featureEntry(`${infrastructure.path}/stock-reservation.ts`,
      adapterSource(contractsPackage, transportSpecifier, ""), { module: "transport", role: "infrastructure" });
    uiEntry = uiPath ? { ...uiPath, content: clientUiSource() } : featureEntry(
      `${uiDirectory.path}/stock-reservation.tsx`, clientUiSource(), { module: "ui", role: "ui" });
    compositionEntry = compositionPath ? { ...compositionPath } : featureEntry(
      `${compositionDirectory.path}/stock-reservation.tsx`, "", { module: "composition", role: "composition" });
  }
  output.set(adapterEntry.path, adapterEntry);
  output.set(uiEntry.path, uiEntry);
  const adapterSpecifier = `@/${adapterEntry.path.slice(`${root}/src/`.length).replace(/\.tsx?$/, ".js")}`;
  const uiSpecifier = `@/${uiEntry.path.slice(`${root}/src/`.length).replace(/\.tsx?$/, ".js")}`;
  output.set(compositionEntry.path, { ...compositionEntry, content: repositoryCompositionSource({
    contractsPackage, useCaseSpecifier, adapterSpecifier, uiSpecifier,
  }) });

  if (!hasPortsAndAdapters) {
    const screenSpecifier = `@/${compositionEntry.path.slice(`${root}/src/`.length).replace(/\.tsx?$/, ".js")}`;
    output.set(publicEntry.path, { ...publicEntry,
      content: `${publicEntry.content}\nexport { StockReservationScreen } from ${JSON.stringify(screenSpecifier)};\n` });
    const publicSpecifier = `@/${publicEntry.path.slice(`${root}/src/`.length).replace(/\.tsx?$/, ".js")}`;
    const importLines = main.content!.match(/^import .*?;$/gm) ?? [];
    if (!importLines.some((line) => line === 'import { createRoot } from "react-dom/client";')) {
      throw new TypeError("The inventory screen cannot connect to the declared React application entry.");
    }
    const inventoryImport = `import { StockReservationScreen as InventoryReservationScreen } from ${JSON.stringify(publicSpecifier)};`;
    const importBlock = renderSeedModuleImports([...importLines, inventoryImport]);
    const body = main.content!.split("\n").filter((line) => !line.startsWith("import ")).join("\n").replace(/^\s+/, "");
    const withImport = `${importBlock}\n\n${body}`;
    const mainContent = withImport.replace('createElement("h1", null, "Your MonoAtlas project"),',
      'createElement("h1", null, "Your MonoAtlas project"),\n    createElement(InventoryReservationScreen, { key: "inventory-reservation" }),');
    if (mainContent === withImport) throw new TypeError("The inventory screen cannot connect to the generated React application view.");
    output.set(main.path, { ...main, content: mainContent });
  }

  return [...output.values()];
}
