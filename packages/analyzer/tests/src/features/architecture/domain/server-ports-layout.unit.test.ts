import { describe, expect, it } from "vitest";

import { projectOwnerArchitectureChoices } from "#src/features/architecture/composition/owner-architecture-choices.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { evaluateFastifyArchitecture } from "#src/features/architecture/domain/fastify-contract.js";
import { authorOwnerArchitecture, projectOwnerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { ownerArchitectureSchemas } from "#src/features/architecture/domain/owner-architecture-schema.js";
import { createServerArchitecture, resolveServerLocation, serverModuleBoundaryPaths, serverPortBoundaryContexts, validateServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { evaluateServerArchitecture, serverRuleApplications } from "#src/features/architecture/domain/server-boundary-contract.js";

function application(layout?: "flat" | "directional") {
  const architecture = createServerArchitecture({
    units: ["orders"],
    modules: { orders: { portsAndAdapters: true, ...(layout === undefined ? {} : { portsAndAdaptersLayout: layout }) } },
  });
  return {
    id: "api", workspaceId: "api", root: "server", owner: { kind: "application", applicationId: "api", workspaceId: "api" } as const,
    units: [{ id: "orders", kind: "module" as const, owner: { kind: "business-unit", applicationId: "api", workspaceId: "api", unitId: "orders" } as const, path: "server/src/modules/orders" }],
    paths: { source: "server/src", units: "server/src/modules", tests: "server/tests", shared: "server/src/shared" },
    support: "architecture" as const, unitKind: "module" as const, rules: {}, testing: null, scaffolding: null,
    profile: { id: "node-server", version: 1 } as const,
    architecture, roles: architecture.layers,
  };
}

describe("server ports and adapters layout", () => {
  it("round trips planning intent without activating storage enforcement", () => {
    const app = application();
    const architecture = createServerArchitecture({ units: ["orders"], modules: { orders: { plannedStorage: "postgres" } } });
    const authored = authorOwnerArchitecture("node-server", architecture);
    expect(authored.modules.orders.decisions["planned-storage"]).toBe("postgres");
    expect(validateDeclarations(ownerArchitectureSchemas["node-server"], authored)).toEqual([]);
    expect(projectOwnerArchitecture("node-server", authored).architecture.modules.orders.plannedStorage).toBe("postgres");
    expect(projectOwnerArchitectureChoices({ applications: [{ ...app, architecture }] }).applications[0].choices).toContainEqual(expect.objectContaining({ id: "planned-storage", value: "postgres" }));
    expect(serverRuleApplications({ ...app, architecture }).some(({ ruleId }) => ruleId === "SERVER-003")).toBe(false);
    const conflicting = createServerArchitecture({ units: ["orders"], modules: { orders: { storage: "memory", plannedStorage: "postgres" } } });
    expect(validateServerArchitecture(conflicting, ["orders"])).toContainEqual(expect.objectContaining({ field: "architecture.modules.orders.plannedStorage" }));
  });

  it("keeps missing layout equivalent to the flat paths", () => {
    const architecture = createServerArchitecture({ units: ["orders"] });
    const app = application();

    expect(serverModuleBoundaryPaths(architecture, "orders", "src/modules/orders")).toEqual({
      ports: "src/modules/orders/application/ports",
      adapters: "src/modules/orders/infrastructure/adapters",
      portsIn: null, portsOut: null, adaptersIn: null, adaptersOut: null,
    });
    expect(resolveServerLocation(app, "server/src/modules/orders/application/ports/repository.ts"))
      .toMatchObject({ portsAndAdaptersLayout: "flat", isPort: true, isAdapter: false, isPortIn: false, isPortOut: false });
  });

  it("resolves all four directional child boundaries for a single module choice", () => {
    const app = application("directional");
    const paths = serverModuleBoundaryPaths(app.architecture, "orders", "server/src/modules/orders");

    expect(paths).toEqual({
      ports: "server/src/modules/orders/application/ports",
      adapters: "server/src/modules/orders/infrastructure/adapters",
      portsIn: "server/src/modules/orders/application/ports/in",
      portsOut: "server/src/modules/orders/application/ports/out",
      adaptersIn: "server/src/modules/orders/infrastructure/adapters/in",
      adaptersOut: "server/src/modules/orders/infrastructure/adapters/out",
    });
    expect(resolveServerLocation(app, `${paths.portsIn}/place-order.ts`))
      .toMatchObject({ portsAndAdaptersLayout: "directional", isPort: true, isPortIn: true, isPortOut: false });
    expect(resolveServerLocation(app, `${paths.adaptersOut}/postgres.ts`))
      .toMatchObject({ isAdapter: true, isAdapterIn: false, isAdapterOut: true });
    expect(serverPortBoundaryContexts(app)[0].boundaries.map(({ nodeId }: { nodeId: string }) => nodeId)).toEqual(expect.arrayContaining([
      "feature.ports-dir", "feature.adapters-dir", "feature.ports-in-dir", "feature.ports-out-dir",
      "feature.adapters-in-dir", "feature.adapters-out-dir",
    ]));
  });

  it("rejects a layout choice when the ports and adapters extension is disabled", () => {
    const architecture = createServerArchitecture({ units: ["orders"], modules: {
      orders: { portsAndAdapters: false, portsAndAdaptersLayout: "directional" },
    } });

    expect(validateServerArchitecture(architecture, ["orders"]))
      .toContainEqual(expect.objectContaining({ field: "architecture.modules.orders.portsAndAdaptersLayout" }));
  });

  it.each([
    ["presentation", []],
    ["infrastructure/adapters/in", ["BOUNDARY-056", "HTTP-001"]],
  ])("keeps Fastify transport ownership explicit for a directional module route in %s", (layer, expected) => {
    const app = application("directional");
    const file = `src/modules/orders/${layer}/orders-adapter.ts`;
    const path = `server/${file}`;
    const route = { file, kind: "business", method: "GET", url: "/orders", body: false, query: false, success: [], errors: [] };
    Object.assign(app.architecture, { fastify: {
      version: 1, entry: { file: "src/app/assembly/app.ts", export: "buildApp" },
      registration: "explicit", modules: {}, routes: [route],
    } });

    const architecture = evaluateServerArchitecture({ application: app, graph: { edges: [{ path, specifier: "fastify", status: "resolved" }] } });
    const fastify = evaluateFastifyArchitecture({
      application: app, facts: { routes: [{ path, method: "GET", url: "/orders", reachable: true }] },
    });
    expect([...architecture.findings, ...fastify.findings].map(({ ruleId }) => ruleId)
      .filter((ruleId) => ["BOUNDARY-056", "HTTP-001"].includes(ruleId))).toEqual(expected);
  });
});
