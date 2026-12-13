import { describe, expect, it } from "vitest";

import { evaluatePortAdapterBindings } from "#src/features/architecture/domain/port-adapter-bindings.js";

const graph = {
  boundaries: [
    { owner: "orders", nodeId: "feature.composition", role: "composition", responsibility: "composition", provenance: [], path: "client/src/features/orders/composition" },
    { owner: "billing", nodeId: "feature.composition", role: "composition", responsibility: "composition", provenance: [], path: "client/src/features/billing/composition" },
  ],
  compositionEntries: [
    { owner: "orders", name: "createOrders", location: { file: "client/src/features/orders/composition/create-orders.ts", line: 1, column: 1 } },
    { owner: "billing", name: "createBilling", location: { file: "client/src/features/billing/composition/setup.ts", line: 1, column: 1 } },
  ],
  bindings: [
    { owner: "orders", entries: ["createOrders"], operation: "createPlaceOrder", parameter: 0, composition: "createOrders", ports: ["orders::ports#OrderStore"],
      location: { file: "client/src/features/orders/composition/create-orders.ts", line: 8, column: 18 },
      status: "missing", candidates: [] },
    { owner: "orders", entries: ["createOrders"], operation: "createPlaceOrder", parameter: 0, composition: "createOrders", dependency: "archive", ports: ["orders::ports#ArchiveStore"],
      location: { file: "client/src/features/orders/composition/create-orders.ts", line: 9, column: 18 },
      status: "bound", candidates: [{ kind: "adapter", symbolId: "orders::adapters#makeArchive", location: { file: "client/src/features/orders/adapters/archive.ts", line: 2, column: 1 } }] },
    { owner: "orders", entries: ["createOrders"], operation: "createPlaceOrder", parameter: 0, composition: "createOrders", dependency: "email", ports: ["orders::ports#Email"],
      location: { file: "client/src/features/orders/composition/create-orders.ts", line: 10, column: 18 },
      status: "unknown", candidates: [], reason: "dynamic-container-resolution" },
    { owner: "billing", entries: ["createBilling"], operation: "createInvoice", parameter: 0, composition: "createBilling", candidates: [], ports: ["billing::ports#Store"],
      location: { file: "client/src/features/billing/composition/setup.ts", line: 4, column: 2 }, status: "missing" },
  ],
  unknown: [{ file: "client/src/features/orders/composition/create-orders.ts", line: 11, column: 3,
    entries: ["createOrders"], reason: "unresolved-composition-call" }],
} as const;

describe("evaluatePortAdapterBindings", () => {
  it("reports confirmed missing bindings and keeps unresolved evidence separate", () => {
    const result = evaluatePortAdapterBindings({ graph, owner: "orders", entries: [
      { file: "client/src/features/orders/composition/create-orders.ts", export: "createOrders" },
    ] });

    expect(result.findings).toEqual([expect.objectContaining({
      ruleId: "BOUNDARY-063", status: "missing", operation: "createPlaceOrder",
    })]);
    expect(result.unknown).toEqual([
      expect.objectContaining({ entry: "createOrders", reason: "dynamic-container-resolution" }),
      expect.objectContaining({ entry: "createOrders", reason: "unresolved-composition-call" }),
    ]);
    expect(result.paths).toEqual(["client/src/features/orders/composition/create-orders.ts"]);
  });

  it("marks unrecognized owned composition exports unknown and ignores entries outside the composition scope", () => {
    const result = evaluatePortAdapterBindings({ graph, owner: "orders", entries: [
      { file: "client/src/features/orders/composition/missing.ts", export: "createOrders" },
      { file: "client/src/features/billing/composition/setup.ts", export: "createBilling" },
      { file: "client/src/features/orders/application/start.ts", export: "createOrders" },
    ] });

    expect(result.findings).toEqual([]);
    expect(result.unknown).toEqual([
      expect.objectContaining({ file: "client/src/features/orders/composition/missing.ts", reason: "configured-composition-export-not-found" }),
    ]);
    expect(result.paths).toEqual(["client/src/features/orders/composition/missing.ts"]);
  });

  it("keeps a configured entry unresolved when no application call was recognized", () => {
    const result = evaluatePortAdapterBindings({
      graph: {
        boundaries: graph.boundaries,
        compositionEntries: [graph.compositionEntries[0]],
        bindings: [],
        unknown: [],
      },
      owner: "orders",
      entries: [{ file: "client/src/features/orders/composition/create-orders.ts", export: "createOrders" }],
    });

    expect(result.findings).toEqual([]);
    expect(result.unknown).toEqual([expect.objectContaining({
      entry: "createOrders", reason: "configured-composition-entry-has-no-recognized-application-call",
    })]);
  });

  it("accepts a recognized call with no required slots and reports duplicate absent variants once", () => {
    const [entry] = graph.compositionEntries;
    const entries = [{ file: entry.location.file, export: entry.name }];
    const compositionEntries = [{ ...entry, hasApplicationCall: true }];
    const withoutPorts = evaluatePortAdapterBindings({
      graph: { ...graph, compositionEntries, bindings: [], unknown: [] },
      owner: entry.owner, entries,
    });
    expect(withoutPorts).toMatchObject({ findings: [], unknown: [] });

    const missing = graph.bindings[0];
    const withMissingBranches = evaluatePortAdapterBindings({
      graph: { ...graph, compositionEntries, bindings: [missing, { ...missing }], unknown: [] },
      owner: entry.owner, entries,
    });
    expect(withMissingBranches.findings).toEqual([expect.objectContaining({ status: "missing" })]);
  });

  it("scopes a shared application entry list to each module composition", () => {
    const entries = [
      { file: "client/src/features/orders/composition/create-orders.ts", export: "createOrders" },
      { file: "client/src/features/billing/composition/setup.ts", export: "createBilling" },
    ];
    const orders = evaluatePortAdapterBindings({ graph, owner: "orders", entries });
    const billing = evaluatePortAdapterBindings({ graph, owner: "billing", entries });

    expect(orders.findings.map(({ entry }) => entry)).toEqual(["createOrders"]);
    expect(billing.findings.map(({ entry }) => entry)).toEqual(["createBilling"]);
    expect(orders.unknown.map(({ reason }) => reason)).toEqual([
      "dynamic-container-resolution", "unresolved-composition-call",
    ]);
    expect(billing.unknown).toEqual([]);
  });
});
