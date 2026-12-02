import { createRepositoryDesign, createRepositorySeedProject, resolveRepositoryModel } from "@repoatlas/analyzer/architecture";
import { describe, expect, it } from "vitest";

import { createPosWmsExample } from "@web/features/seed-design/domain/pos-wms-example.js";
import { updateRepositoryChoice, updateRepositoryUnits } from "@web/features/seed-design/domain/repository-draft.js";

describe("POS and WMS repository example", () => {
  it("creates a generic, editable repository with client, API, contracts, and core owners", () => {
    const config = createPosWmsExample();
    const model = resolveRepositoryModel(config);
    const project = createRepositorySeedProject(createRepositoryDesign(config));

    expect(config).not.toHaveProperty("system");
    expect(model.applications.find(({ id }) => id === "client")?.units.map(({ id }) => id)).toEqual(["checkout", "inventory"]);
    expect(model.applications.find(({ id }) => id === "api")?.units.map(({ id }) => id)).toEqual(["checkout", "inventory", "orders"]);
    expect(model.packages.map(({ id }) => id)).toEqual(["contracts", "core"]);
    expect(config.packages.contracts.scaffolding).toEqual({ examples: true });
    expect(config.packages.core.scaffolding).toEqual({ examples: true });
    expect(config.externalPackages?.zustand?.entries["./vanilla"]?.capabilities).toEqual(["browser"]);
    expect(config.externalPackages?.fastify?.entries["."]?.capabilities).toEqual(["node"]);
    expect(config.tooling.typescript).toMatchObject({ projects: [
      "apps/api/tsconfig.json", "apps/client/tsconfig.json", "packages/contracts/tsconfig.json", "packages/core/tsconfig.json",
    ] });
    expect(project.architecture.profile).toBe("repository-model");
    expect(project.entries.some(({ path }) => path === "apps/client/src/features/checkout/index.ts")).toBe(true);
    expect(project.entries.find(({ path }) => path === "apps/client/src/features/inventory/index.ts")?.content)
      .toContain('export { StockReservationScreen } from "@/features/inventory/composition/_create-stock-reservation.example.js"');
    expect(project.entries.some(({ path }) => path.includes("cart") && path.includes("checkout"))).toBe(true);
    expect(project.entries.find(({ path }) => path === "apps/client/src/features/inventory/domain/examples/_reserve-stock.example.ts")?.content).toContain("reserveStock");
    expect(project.entries.find(({ path }) => path === "apps/client/src/features/inventory/application/use-cases/_reserve-stock-use-case.example.ts")?.content).toContain("getAvailableStock");
    expect(project.entries.some(({ path }) => path === "apps/client/src/features/inventory/application/ports/_stock-reservation.types.example.ts")).toBe(true);
    expect(project.entries.some(({ path }) => path === "apps/client/src/features/inventory/infrastructure/adapters/_memory-stock-reservation.example.ts")).toBe(true);
    expect(project.entries.some(({ path }) => path === "apps/client/src/features/inventory/composition/_create-stock-reservation.example.tsx")).toBe(true);
    expect(project.entries.some(({ path }) => path === "apps/client/src/features/inventory/ui/components/_stock-reservation.example.tsx")).toBe(true);
    expect(project.entries.some(({ path }) => path.endsWith("/greet.ts"))).toBe(false);
    expect(project.entries.find(({ path }) => path === "apps/client/src/app/main.ts")?.content)
      .toContain("import { StockReservationScreen as ");
    expect(project.entries.some(({ path }) => path === "apps/api/src/modules/orders/index.ts")).toBe(true);
    expect(project.entries.some(({ path }) => path === "packages/contracts/src/index.ts")).toBe(true);
    expect(project.entries.find(({ path }) => path === "packages/contracts/src/contracts/product.ts")?.contentKind).toBe("example");
    expect(project.entries.find(({ path }) => path === "packages/contracts/src/contracts/checkout.ts")?.content).toContain("CheckoutRequest");
    expect(project.entries.find(({ path }) => path === "packages/core/src/money/line-total.ts")?.contentKind).toBe("example");
    expect(project.entries.some(({ path }) => path.includes("notes-routes"))).toBe(false);
    expect(createRepositorySeedProject(createRepositoryDesign(config)).entries).toEqual(project.entries);
  });

  it("keeps ordinary API additions and client ports-and-adapters edits renderable", () => {
    let config = createPosWmsExample();
    config = updateRepositoryUnits(config, "api", [...config.applications.api.units, "billing"]);
    config = updateRepositoryChoice(config, "client", "checkout", "extensions", "ports-and-adapters", true);
    const project = createRepositorySeedProject(createRepositoryDesign(config));

    expect(project.entries.some(({ path }) => path === "apps/api/src/modules/billing/index.ts")).toBe(true);
    expect(config.applications.client.architecture?.profile).toBe("feature-layered");
    expect(project.entries.some(({ path }) => path.replace(/\/$/, "") === "apps/client/src/features/checkout/application/ports")).toBe(true);
  });

  it("keeps the original domain-only reservation example available without ports and adapters", () => {
    let config = createPosWmsExample();
    config = updateRepositoryChoice(config, "client", "inventory", "extensions", "ports-and-adapters", false);
    const project = createRepositorySeedProject(createRepositoryDesign(config));

    expect(project.entries.some(({ path }) => path === "apps/client/src/features/inventory/domain/examples/_reserve-stock.example.ts")).toBe(true);
    expect(project.entries.some(({ path }) => path === "apps/client/src/features/inventory/infrastructure/adapters/_memory-stock-reservation.example.ts")).toBe(false);
  });

  it("resolves inventory example imports from the selected feature source root", () => {
    let config = createPosWmsExample();
    config = updateRepositoryUnits(config, "client", ["checkout", "stockroom"]);
    config = updateRepositoryChoice(config, "client", "stockroom", "extensions", "ports-and-adapters", true);
    const client = config.applications.client;
    const selection = client.scaffolding?.selection;
    const renamedExample = { ...client, scaffolding: { ...client.scaffolding!, selection: {
      ...selection!, examples: [{ id: "inventory-reservation", owner: "stockroom" }],
    } } };
    config = createRepositoryDesign({ ...config, applications: { ...config.applications, client: renamedExample } }).config;
    const project = createRepositorySeedProject(createRepositoryDesign(config));

    expect(project.entries.find(({ path }) => path === "apps/client/src/features/stockroom/application/use-cases/_reserve-stock-use-case.example.ts")?.content)
      .toContain("@/features/stockroom/domain/examples/_reserve-stock.example.js");
    expect(project.entries.find(({ path }) => path === "apps/client/src/features/stockroom/composition/_create-stock-reservation.example.tsx")?.content)
      .toContain("@/features/stockroom/ui/components/_stock-reservation.example.js");
  });

  it("returns a fresh model on each call", () => {
    const first = createPosWmsExample();
    const second = createPosWmsExample();
    (first as unknown as { workspaces: { api: { root: string } } }).workspaces.api.root = "changed";
    expect(second.workspaces.api.root).not.toBe("changed");
    expect(createPosWmsExample().workspaces.api.root).toBe(second.workspaces.api.root);
  });
});
