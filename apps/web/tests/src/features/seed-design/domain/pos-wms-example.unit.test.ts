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
    expect(model.applications.find(({ id }) => id === "client")?.units.map(({ id }) => id)).toEqual([
      "catalog", "checkout", "inventory", "orders", "fulfillment",
    ]);
    expect(model.applications.find(({ id }) => id === "api")?.units.map(({ id }) => id)).toEqual([
      "catalog", "checkout", "inventory", "orders", "fulfillment",
    ]);
    expect(model.packages.map(({ id }) => id)).toEqual(["contracts", "core"]);
    expect(project.architecture.profile).toBe("repository-model");
    expect(project.entries.some(({ path }) => path === "apps/client/src/features/orders/index.ts")).toBe(true);
    expect(project.entries.find(({ path }) => path.endsWith("/_reserve-stock.example.ts"))?.content).toContain("reserveStock");
    expect(project.entries.some(({ path }) => path.endsWith("/greet.ts"))).toBe(false);
    expect(project.entries.some(({ path }) => path === "apps/api/src/modules/orders/index.ts")).toBe(true);
    expect(project.entries.some(({ path }) => path === "packages/contracts/src/index.ts")).toBe(true);
    expect(project.entries.some(({ path }) => path.includes("notes-routes"))).toBe(false);
    expect(createRepositorySeedProject(createRepositoryDesign(config)).entries).toEqual(project.entries);
  });

  it("keeps ordinary API additions and client ports-and-adapters edits renderable", () => {
    let config = createPosWmsExample();
    config = updateRepositoryUnits(config, "api", [...config.applications.api.units, "billing"]);
    config = updateRepositoryChoice(config, "client", "orders", "extensions", "ports-and-adapters", true);
    const project = createRepositorySeedProject(createRepositoryDesign(config));

    expect(project.entries.some(({ path }) => path === "apps/api/src/modules/billing/index.ts")).toBe(true);
    expect(config.applications.client.architecture?.profile).toBe("feature-layered");
    expect(project.entries.some(({ path }) => path.replace(/\/$/, "") === "apps/client/src/features/orders/application/ports")).toBe(true);
  });

  it("returns a fresh model on each call", () => {
    const first = createPosWmsExample();
    const second = createPosWmsExample();
    (first as unknown as { workspaces: { api: { root: string } } }).workspaces.api.root = "changed";
    expect(second.workspaces.api.root).not.toBe("changed");
    expect(createPosWmsExample().workspaces.api.root).toBe(second.workspaces.api.root);
  });
});
