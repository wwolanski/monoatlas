import { createRepositoryDesign, createRepositorySeedProject, createSeedDesign, createSeedProject, getRepositoryModelReference, inspectRepositoryModelPath, readRepositoryDesign, resolveRepositoryModel } from "@monoatlas/analyzer/architecture";
import { describe, expect, it } from "vitest";

import { createPosWmsExample } from "@web/features/seed-design/domain/pos-wms-example.js";
import { repositoryNavigation, updateRepositoryChoice, updateRepositoryUnits } from "@web/features/seed-design/domain/repository-draft.js";

const seed = (config: ReturnType<typeof createPosWmsExample>) => {
  const client = config.applications.client;
  const selection = client.scaffolding?.selection && typeof client.scaffolding.selection === "object" && !Array.isArray(client.scaffolding.selection)
    ? client.scaffolding.selection as { excluded?: unknown[]; examples?: unknown[] }
    : {};
  const seeded = { ...config, applications: { ...config.applications, client: { ...client,
    scaffolding: { ...(client.scaffolding ?? {}), version: 1, runtime: "react-vite",
      selection: { starters: true, excluded: selection.excluded ?? [], examples: selection.examples ?? [] } },
  } } };
  return createRepositorySeedProject(createRepositoryDesign(seeded));
};

describe("POS and WMS repository example", () => {
  it("declares explicit TypeScript projects for each owned workspace", () => {
    const config = createPosWmsExample();
    const projects = [
      "apps/api/tsconfig.json",
      "apps/client/tsconfig.json",
      "packages/contracts/tsconfig.json",
      "packages/core/tsconfig.json",
      "packages/warehouse/tsconfig.json",
    ];

    expect(config.tooling.typescript).toMatchObject({ projects, lintProject: ".monoatlas/tsconfig.eslint.json" });
    expect(config.tooling.tools).toMatchObject({ typecheck: { enabled: true, projects } });
    expect(config.tooling.paths).toMatchObject({ tsconfig: "tsconfig.json" });
  });

  it("declares the inventory connection and emits the same HTTP operations, contract and public package dependencies", () => {
    const config = createPosWmsExample();
    const model = resolveRepositoryModel(config);
    const project = seed(config);
    const files = new Map(project.entries.filter(({ kind }) => kind === "file").map((entry) => [entry.path, entry]));
    expect(project.entries.filter(({ reason }) => !reason?.message).map(({ path }) => path)).toEqual([]);
    const client = config.applications.client;
    const api = config.applications.api;
    expect(client.units).toEqual(expect.arrayContaining(["checkout", "inventory"]));
    expect(api.units).toEqual(["inventory"]);
    expect(model.packages.map(({ id }) => id)).toEqual(["contracts", "core", "warehouse"]);
    expect(client.architecture).toMatchObject({ features: { inventory: { extensions: { "backend-integration": true } } } });
    const operations = Object.values(config.system!.operations);
    expect(operations.map((operation) => operation.method).sort()).toEqual(["GET", "POST"]);
    for (const operation of operations) {
      expect(api.architecture).toMatchObject({ fastify: { routes: expect.arrayContaining([
        expect.objectContaining({ method: operation.method, url: operation.path, kind: "business" }),
      ]) } });
      expect(files.get(operation.source)?.content).toContain(operation.routeExport);
      expect(config.system!.contracts[operation.contract.id].owner).toBe("contracts");
    }
    expect(Object.values(config.system!.consumers)).toContainEqual(expect.objectContaining({ owner: "client" }));
    for (const app of ["api", "client"]) {
      const manifest: unknown = JSON.parse(files.get(`apps/${app}/package.json`)!.content!);
      expect(manifest).toMatchObject({ dependencies: { "@example/contracts": expect.any(String) } });
    }
    const apiManifest: unknown = JSON.parse(files.get("apps/api/package.json")!.content!);
    expect(apiManifest).toMatchObject({ dependencies: { "@example/core": expect.any(String), "@example/warehouse": expect.any(String) } });
    expect(files.get("packages/contracts/src/contracts/product.ts")?.contentKind).toBe("example");
    expect(files.get("packages/core/src/domain/money/line-total.ts")?.contentKind).toBe("example");
    expect([...files.keys()].filter((path) => path.endsWith("README.md"))).toEqual(["README.md"]);
    expect(seed(config).fingerprint).toBe(project.fingerprint);
  });

  it("preserves three layouts and follows the warehouse public entries through inspection and generation", () => {
    const config = readRepositoryDesign(createRepositoryDesign(createPosWmsExample()));
    expect(config.packages.contracts.policy.layout).toBe("flat");
    expect(config.packages.core.policy.layout).toBe("layered");
    expect(config.packages.warehouse.policy).toMatchObject({
      layout: "feature-layered",
      features: {
        stock: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" },
        movements: { portsAndAdapters: false, portsAndAdaptersLayout: null },
      },
    });
    const files = new Map(seed(config).entries.map(({ path, content }) => [path, content]));
    const root = "packages/warehouse/src/features";
    const port = `${root}/stock/application/ports/out/stock-store-port.ts`;
    const adapter = `${root}/stock/infrastructure/adapters/out/memory-stock-adapter.ts`;
    expect(files.get("packages/core/src/index.ts")).toContain("./application/money/format-money.js");
    expect(files.get("packages/warehouse/src/index.ts")).toContain("./features/stock/index.js");
    expect(files.get(`${root}/stock/application/stock-ledger.ts`)).toContain("../../movements/index.js");
    expect(files.get(`${root}/movements/index.ts`)).toContain("./domain/issued-quantity.js");
    expect(files.get(adapter)).toContain("StockStorePort");
    expect([...files.values()].some(content => content?.includes('import { createStockLedger } from "@example/warehouse"'))).toBe(true);
    expect(repositoryNavigation(getRepositoryModelReference(config))).toContainEqual(
      expect.objectContaining({ path: `${root}/stock/index.ts`, kind: "file" }));
    const checks = (path: string) => inspectRepositoryModelPath(config, path).ruleApplications.map(({ ruleId }) => ruleId);
    expect(checks(port)).toContain("STRUCTURE-009");
    expect(checks(adapter)).toContain("STRUCTURE-010");
    expect(checks(`${root}/movements/domain/issued-quantity.ts`)).not.toContain("STRUCTURE-009");
  });

  it("includes executable tests and a gate covering both applications and all three shared packages", () => {
    const config = createPosWmsExample();
    const project = seed(config);
    expect(config.applications.client.testing?.runner).toBe("vitest");
    expect(config.applications.api.testing?.runner).toBe("node-test");
    const testing = config.testingSystem!;
    expect(testing.suites.map(({ kind }) => kind)).toEqual(expect.arrayContaining(["e2e", "unit", "integration"]));
    const gate = testing.gates.find(({ id }) => id === "pos-wms-primary")!;
    expect([...gate.scopeOwners].sort()).toEqual(["application:api", "application:client", "package:contracts", "package:core", "package:warehouse"]);
    expect(gate.requiredSuites.map(({ suite }) => suite).sort()).toEqual(testing.suites.map(({ id }) => id).sort());
    for (const root of ["apps/client", "apps/api", "packages/core", "packages/contracts", "packages/warehouse"]) {
      expect(project.entries.some(({ path, kind }) => kind === "file" && path.startsWith(`${root}/tests/`) && /\.test\./.test(path))).toBe(true);
    }
  });

  it("renders direct Inventory transport from the client transport and declared API CORS origin", () => {
    const source = createPosWmsExample();
    const api = source.applications.api;
    const client = source.applications.client;
    const architecture = api.architecture;
    if (architecture?.profile !== "module-layered" || !architecture.fastify) throw new Error("Expected a layered HTTP API.");
    const config: ReturnType<typeof createPosWmsExample> = { ...source, applications: { ...source.applications,
      api: { ...api, architecture: { ...architecture, fastify: {
        ...architecture.fastify, options: { ...architecture.fastify.options,
        cors: { origin: { env: "WEB_ORIGIN" }, credentials: false, rejectInvalidOrigin: true } },
      } } },
      client: { ...client, transport: { api: "api", mode: "cors" } },
    } };

    const project = seed(config);
    const files = new Map(project.entries.map(({ path, content }) => [path, content]));
    const transport = [...files].find(([path, content]) => path.endsWith("/client.ts") && content?.includes("VITE_API_URL"))?.[1];
    expect(transport).toContain("new URL(path, apiBaseUrl)");
    expect(files.get("apps/client/vite.config.js")).not.toContain('proxy: { "/api"');
    expect(files.get("apps/client/playwright.config.js")).toContain('"WEB_ORIGIN":"http://127.0.0.1:45173"');
    expect(files.get("apps/client/playwright.config.js")).toContain('"VITE_API_URL":"http://127.0.0.1:43129"');
  });

  it("keeps Vite proxy transport when API CORS is enabled but the client selects proxy", () => {
    const source = createPosWmsExample();
    const api = source.applications.api;
    const architecture = api.architecture;
    if (architecture?.profile !== "module-layered" || !architecture.fastify) throw new Error("Expected a layered HTTP API.");
    const config: ReturnType<typeof createPosWmsExample> = { ...source, applications: { ...source.applications, api: { ...api, architecture: {
      ...architecture, fastify: { ...architecture.fastify, options: { ...architecture.fastify.options,
        cors: { origin: { env: "WEB_ORIGIN" }, credentials: false, rejectInvalidOrigin: true } } },
    } } } };

    const project = seed(config);
    const files = new Map(project.entries.map(({ path, content }) => [path, content]));
    expect(config.applications.client.transport).toEqual({ api: "api", mode: "proxy" });
    expect(files.get("apps/client/vite.config.js")).toContain('proxy: { "/api"');
    expect(files.get("apps/client/playwright.config.js")).toContain('"API_PROXY_TARGET":"http://127.0.0.1:43129"');
    expect(files.get("apps/client/playwright.config.js")).toContain('"WEB_ORIGIN":"http://127.0.0.1:45173"');
    expect([...files.values()].filter((content) => typeof content === "string").some((content) => content.includes("VITE_API_URL"))).toBe(false);
  });

  it("keeps ordinary API additions and client architecture edits renderable", () => {
    let config = createPosWmsExample();
    config = updateRepositoryUnits(config, "api", [...config.applications.api.units, "billing"]);
    config = updateRepositoryChoice(config, "client", "checkout", "extensions", "ports-and-adapters", true);
    const project = seed(config);
    expect(project.entries.some(({ path }) => path === "apps/api/src/modules/billing/index.ts")).toBe(true);
    expect(project.entries.some(({ path }) => path === "apps/client/src/features/checkout/application/ports")).toBe(true);
    expect(project.entries.some(({ path }) => path.includes("notes-routes"))).toBe(false);
  });

  it("keeps the connected stock screen when dedicated port and adapter directories are disabled", () => {
    let config = createPosWmsExample();
    config = updateRepositoryChoice(config, "client", "inventory", "extensions", "ports-and-adapters", false);
    const client = config.applications.client.architecture;
    if (client?.profile !== "feature-layered") throw new Error("Expected a layered client.");
    expect(client.features.inventory.decisions["ports-and-adapters-layout"]).toBeNull();
    const api = config.applications.api;
    const architecture = api.architecture;
    if (architecture?.profile !== "module-layered") throw new Error("Expected a layered API.");
    const inventory = { ...architecture.modules.inventory, portsAndAdapters: false };
    delete inventory.portsAndAdaptersLayout;
    config = { ...config, applications: { ...config.applications, api: { ...api, architecture: {
      ...architecture, modules: { ...architecture.modules, inventory },
    } } } };
    const files = seed(config).entries.filter(({ kind }) => kind === "file");
    expect(files.find(({ path }) => path === "apps/client/src/features/inventory/index.ts")?.content).toContain("StockReservationScreen");
    expect(files.find(({ path }) => path === "apps/client/src/app/main.ts")?.content).toContain("@/features/inventory/index.js");
    expect(files.some(({ path, content }) => path.startsWith("apps/client/src/features/inventory/") && content?.includes("/api/v1/inventory/reservations"))).toBe(true);
    expect(files.some(({ path }) => path.endsWith("inventory/infrastructure/in-memory-stock.ts"))).toBe(true);
  });

  it("rejects the removed system scaffolding field before preview export", () => {
    const config = createPosWmsExample();
    const system = config.system!;
    expect(() => seed(updateRepositoryChoice(config, "client", "inventory", "extensions", "backend-integration", false))).toThrow("backend-integration");
    const legacySystem = { ...system, scaffolding: { persistence: "postgres" } } as unknown as typeof system;
    expect(() => seed({ ...config, system: legacySystem })).toThrow("scaffolding");
  });

  it.each([false, true])("keeps the standalone stock example usable for a custom feature (ports %s)", (enabled) => {
    const project = createSeedProject(createSeedDesign({ featureNames: ["stockroom"],
      architecture: { features: { stockroom: { extensions: { "ports-and-adapters": enabled } } } },
      selection: { starters: false, excluded: [], examples: [{ id: "inventory-reservation", owner: "stockroom" }] },
    }));
    const rule = project.entries.find(({ path }) => path.endsWith("/stockroom/domain/examples/_reserve-stock.example.ts"));
    expect(rule?.content).toContain("reserveStock");
    const screen = project.entries.find(({ path }) => path.endsWith("/stockroom/composition/_create-stock-reservation.example.tsx"));
    expect(screen?.content?.includes("@/features/stockroom/ui/components/_stock-reservation.example.js") ?? false).toBe(enabled);
    expect(Boolean(screen)).toBe(enabled);
  });

  it("returns an independent design each time", () => {
    const first = createPosWmsExample();
    const second = createPosWmsExample();
    expect(first).toEqual(second);
    expect(first.workspaces.api).not.toBe(second.workspaces.api);
  });
});
