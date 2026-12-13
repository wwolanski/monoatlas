import { describe, expect, it } from "vitest";

import { createReferenceArchitecture, getArchitectureOptions, normalizeArchitecture, setArchitectureExtension } from "#src/public/architecture.js";

const enabled = { "backend-integration": true, "server-cache": true };
const query = { "server-cache-library": "tanstack-query" };
const resolve = (architecture: object, featureName = "orders") => {
  const normalized = normalizeArchitecture(architecture);
  if (normalized === null) throw new Error("Expected valid architecture input.");
  return createReferenceArchitecture({ architecture: normalized, featureName, paths: { source: "client", features: "client/modules" } });
};

describe("optional TanStack Query architecture", () => {
  it("requires explicit cache activation and preserves independent feature choices", () => {
    expect(() => resolve({ decisions: query })).toThrow(/requires enabled extension/);
    const architecture = { extensions: enabled, features: { orders: { decisions: query } } };
    const orders = resolve(architecture);
    const billing = resolve(architecture, "billing");
    expect(orders.decisionRecord.find(({ id }) => id === "server-cache-library"))
      .toMatchObject({ active: true, value: "tanstack-query", module: "server-cache", source: "feature" });
    expect(billing.decisionRecord.find(({ id }) => id === "server-cache-library"))
      .toMatchObject({ value: "none" });
    expect(orders.policyBindings.some(({ id }) => id === "tanstack-query")).toBe(true);
    expect(billing.policyBindings.some(({ id }) => id === "tanstack-query")).toBe(false);
    expect(orders.extensionRecord.find(({ id }) => id === "client-state")!.enabled).toBe(false);
  });

  it("offers the integration through the shared options API and clears it with the owning capability", () => {
    const reference = resolve({ extensions: enabled });
    const cache = reference.nodes.find(({ module }) => module === "server-cache") ?? null;
    const options = getArchitectureOptions(reference, cache, { featureName: "orders" });
    expect(options.decisions.find(({ id }) => id === "server-cache-library")!.options)
      .toContainEqual(expect.objectContaining({ value: "tanstack-query", available: true }));
    const disabled = setArchitectureExtension({ extensions: enabled, decisions: query }, "backend-integration", false);
    expect(disabled.decisions).not.toHaveProperty("server-cache-library");
    expect(resolve(disabled).policyBindings.some(({ id }) => id === "tanstack-query")).toBe(false);
  });

  it("composes with API, application, transport, cache strategy and renamed layers", () => {
    for (const api of ["flat", "read-write"]) for (const contracts of ["colocated", "dto"])
      for (const operations of ["flat", "read-write"]) for (const transport of ["shared", "feature"])
        for (const invalidation of ["colocated", "events"]) {
          const reference = resolve({
            extensions: enabled,
            layers: { application: "logic", infrastructure: "adapters", ui: "ui", composition: "wiring" },
            decisions: { ...query, "api-operations": api, "api-contracts": contracts,
              "use-case-organization": operations, "http-client": transport, "cache-invalidation": invalidation },
          });
          expect(reference.nodes.find(({ nodeId }) => nodeId === "feature.server-cache.infrastructure.api.cache"))
            .toMatchObject({ role: "infrastructure", path: "client/modules/orders/adapters/api/cache" });
          expect(reference.nodes.find(({ nodeId }) => nodeId === "feature.composition"))
            .toMatchObject({ role: "composition", path: "client/modules/orders/wiring", required: true });
          expect(reference.policyBindings.find(({ id }) => id === "tanstack-query")!.checks)
            .toContainEqual(expect.objectContaining({ kind: "review", rules: [] }));
        }
  });
});
