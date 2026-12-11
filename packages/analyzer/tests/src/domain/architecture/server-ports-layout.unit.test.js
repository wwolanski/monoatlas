import { describe, expect, it } from "vitest";

import { createServerArchitecture, resolveServerLocation, serverModuleBoundaryPaths, serverPortBoundaryContexts, validateServerArchitecture } from "#src/domain/architecture/server-architecture.js";

function application(layout) {
  const architecture = createServerArchitecture({
    units: ["orders"],
    modules: { orders: { portsAndAdapters: true, ...(layout === undefined ? {} : { portsAndAdaptersLayout: layout }) } },
  });
  return {
    id: "api", workspaceId: "api", root: "server", units: [{ id: "orders", path: "server/src/modules/orders" }],
    architecture, roles: architecture.layers,
  };
}

describe("server ports and adapters layout", () => {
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
    expect(serverPortBoundaryContexts(app)[0].boundaries.map(({ nodeId }) => nodeId)).toEqual(expect.arrayContaining([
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
});
