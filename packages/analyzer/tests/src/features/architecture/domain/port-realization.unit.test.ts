import { describe, expect, it } from "vitest";

import type { PortAdapterBinding, PortAdapterContract, PortAdapterGraph, PortAdapterUse } from "#src/features/architecture/domain/import-boundaries.types.js";
import { evaluatePortRealization } from "#src/features/architecture/domain/port-realization.js";

const owner = { id: "orders", path: "apps/shop/src/features/orders" };
const port: PortAdapterContract = {
  id: "orders::apps/shop/src/features/orders/application/ports/order-port.ts#OrderPort", owner: "orders",
  file: "apps/shop/src/features/orders/application/ports/order-port.ts", name: "OrderPort", direction: "out",
  location: { file: "apps/shop/src/features/orders/application/ports/order-port.ts", line: 2, column: 1 },
  status: "operational", operations: ["load"],
};
const compositionId = "orders::apps/shop/src/features/orders/composition/setup.ts#setupOrders";
const compositionSite = { file: "apps/shop/src/features/orders/composition/setup.ts", line: 8, column: 15 };
const baseGraph = (overrides: Partial<PortAdapterGraph> = {}): PortAdapterGraph => ({
  apiVersion: "monoatlas.ports-and-adapters/v1", status: "observed",
  boundaries: [{ owner: "orders", nodeId: "feature.ports-dir", path: "apps/shop/src/features/orders/application/ports",
    role: "application", responsibility: "outbound-port", provenance: [] }],
  symbols: [{ id: compositionId, owner: "orders", file: "apps/shop/src/features/orders/composition/setup.ts", name: "setupOrders",
    responsibilities: ["composition"], location: { file: "apps/shop/src/features/orders/composition/setup.ts", line: 4, column: 1 } }],
  relations: [], portContracts: [port], uses: [], bindings: [], adapterPoints: [], unknown: [], ...overrides,
});
const use = (overrides: Partial<PortAdapterUse> = {}): PortAdapterUse => ({
  owner: "orders", port: port.id, sourceSymbol: compositionId, candidateSymbol: "orders::adapter#makeOrder",
  site: compositionSite, kind: "invocation", context: "production", status: "observed", ...overrides,
});
const binding = (status: PortAdapterBinding["status"], overrides: Partial<PortAdapterBinding> = {}): PortAdapterBinding => ({
  owner: "orders", composition: compositionId, operation: "orders::apps/shop/src/features/orders/application/load-order.ts#loadOrder",
  entries: ["setupOrders"], parameter: 0, dependency: "store", ports: [port.id], location: compositionSite, status,
  candidates: status === "bound" ? [{ kind: "adapter", symbolId: "orders::adapter#makeOrder", location: { file: "apps/shop/src/features/orders/infrastructure/adapters/order-adapter.ts", line: 1, column: 1 } }] : [],
  ...(status === "unknown" ? { reason: "dynamic-provider" } : {}), ...overrides,
});

describe("port realization evidence", () => {
  it("reports only a missing definition when the owner has only a DTO or an empty port directory", () => {
    const dto: PortAdapterContract = { ...port, id: `${port.id}Dto`, name: "OrderDto", status: "type-only", operations: [] };
    const result = evaluatePortRealization({ owner, graph: baseGraph({ portContracts: [dto] }) });
    expect(result.findings.map(({ ruleId }) => ruleId)).toEqual(["API-027"]);
    expect(result.rules).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "API-027", status: "observed" }),
      expect.objectContaining({ ruleId: "API-028", status: "not-applicable" }),
      expect.objectContaining({ ruleId: "BOUNDARY-077", status: "not-applicable" }),
    ]));
  });

  it("evaluates production use existentially and ignores type-only, import-only and test-only use", () => {
    const contracts = [port, { ...port, id: `${port.id}Second`, name: "OtherPort" }];
    const nonProduction = [use({ kind: "type", context: "production" }), use({ kind: "import", context: "production" }), use({ kind: "invocation", context: "test" })];
    const unused = evaluatePortRealization({ owner, graph: baseGraph({ portContracts: contracts, uses: nonProduction }) });
    expect(unused.findings.filter(({ ruleId }) => ruleId === "API-028")).toHaveLength(1);
    expect(unused.findings.find(({ ruleId }) => ruleId === "API-028")?.path).toBe(port.file);
    const used = evaluatePortRealization({ owner, graph: baseGraph({ portContracts: contracts,
      uses: [...nonProduction, use({ port: contracts[1].id, sourceSymbol: "orders::application#read", site: { file: "apps/shop/src/features/orders/application/read.ts", line: 5 }, kind: "invocation" })] }) });
    expect(used.findings.some(({ ruleId }) => ruleId === "API-028")).toBe(false);
    expect(used.rules.find(({ ruleId }) => ruleId === "API-028")).toMatchObject({ status: "observed", paths: ["apps/shop/src/features/orders/application/read.ts"] });
  });

  it("does not let an unrelated shadowed composition call obscure known port-use absence", () => {
    const result = evaluatePortRealization({ owner, graph: baseGraph({ unknown: [
      { file: compositionSite.file, line: compositionSite.line, column: compositionSite.column, reason: "shadowed-composition-call" },
    ] }) });
    expect(result.findings.filter(({ ruleId }) => ruleId === "API-028")).toHaveLength(1);
    expect(result.unknown.filter(({ ruleId }) => ruleId === "API-028")).toEqual([]);
    expect(result.rules.find(({ ruleId }) => ruleId === "API-028")).toMatchObject({ status: "observed" });
  });

  it("distinguishes bound, missing and mismatched required bindings and leaves unknown unresolved", () => {
    const configured = [use()];
    const bound = evaluatePortRealization({ owner, graph: baseGraph({ uses: configured, bindings: [binding("bound")] }) });
    expect(bound.findings.some(({ ruleId }) => ruleId === "BOUNDARY-077")).toBe(false);
    expect(bound.rules.find(({ ruleId }) => ruleId === "BOUNDARY-077")).toMatchObject({ status: "observed" });

    const missing = evaluatePortRealization({ owner, graph: baseGraph({ uses: configured, bindings: [binding("missing")] }) });
    expect(missing.findings.filter(({ ruleId }) => ruleId === "BOUNDARY-077")).toHaveLength(1);
    const mismatch = evaluatePortRealization({ owner, graph: baseGraph({ uses: configured, bindings: [binding("mismatched")] }) });
    expect(mismatch.findings.find(({ ruleId }) => ruleId === "BOUNDARY-077")?.details).toContain("different operational port");
    const dynamic = evaluatePortRealization({ owner, graph: baseGraph({ uses: [use({ status: "unknown", reason: "dynamic-provider" })], bindings: [binding("unknown")] }) });
    expect(dynamic.findings.some(({ ruleId }) => ruleId === "BOUNDARY-077")).toBe(false);
    expect(dynamic.unknown.some(({ ruleId, reason }) => ruleId === "BOUNDARY-077" && reason === "dynamic-provider")).toBe(true);
  });

  it("does not infer a required composition binding from a valid optional or application-side invocation", () => {
    const result = evaluatePortRealization({ owner, graph: baseGraph({ uses: [use({ sourceSymbol: "orders::application#readOrder" })], bindings: [] }) });
    expect(result.findings.some(({ ruleId }) => ruleId === "API-028")).toBe(false);
    expect(result.findings.some(({ ruleId }) => ruleId === "BOUNDARY-077")).toBe(false);
    expect(result.rules.find(({ ruleId }) => ruleId === "BOUNDARY-077")).toMatchObject({ status: "not-applicable" });
  });

  it("consumes explicit inbound adapter-port relations when the graph supplies them", () => {
    const inbound = { ...port, id: `${port.id}Inbound`, name: "OrderHandler", direction: "in" as const };
    const adapterId = "orders::apps/shop/src/features/orders/infrastructure/adapters/in/order-handler.ts#handleOrder";
    const graph = baseGraph({ portContracts: [inbound], uses: [], adapterPoints: [{ symbolId: adapterId, owner: "orders",
      file: "apps/shop/src/features/orders/infrastructure/adapters/in/order-handler.ts", name: "handleOrder", direction: "in",
      location: { file: "apps/shop/src/features/orders/infrastructure/adapters/in/order-handler.ts", line: 3, column: 1 },
      status: "declared", ports: [inbound.id], portBindings: [{ id: inbound.id, owner: "orders", direction: "in" }] }],
      relations: [{ kind: "binding", source: adapterId, target: inbound.id,
        location: { file: "apps/shop/src/features/orders/infrastructure/adapters/in/order-handler.ts", line: 3, column: 1 },
        provenance: "explicit-inbound-port-parameter-type", recognition: "recognized" }] });
    const result = evaluatePortRealization({ owner, graph });
    expect(result.findings.some(({ ruleId }) => ruleId === "BOUNDARY-077")).toBe(false);
    expect(result.rules.find(({ ruleId }) => ruleId === "BOUNDARY-077")).toMatchObject({ status: "observed" });
  });

  it("does not duplicate a cause owned by an explicit BOUNDARY-063 entry", () => {
    const result = evaluatePortRealization({ owner, graph: baseGraph({ uses: [use()], bindings: [binding("missing")] }),
      boundary063Entries: [{ file: compositionSite.file, export: "setupOrders" }] });
    expect(result.findings.some(({ ruleId }) => ruleId === "BOUNDARY-077")).toBe(false);
    expect(result.rules.find(({ ruleId }) => ruleId === "BOUNDARY-077")).toMatchObject({ status: "observed" });
  });

  it("keeps omitted legacy fields and unrelated unknown paths scoped to relevant assessments", () => {
    const old = baseGraph({ portContracts: undefined, uses: undefined, bindings: undefined,
      status: "observed", symbols: [{ id: port.id, owner: "orders", file: port.file, name: port.name,
        responsibilities: ["outbound-port"], location: port.location }] });
    const legacy = evaluatePortRealization({ owner, graph: old });
    expect(legacy.rules.find(({ ruleId }) => ruleId === "API-027")).toMatchObject({ status: "observed" });
    expect(legacy.rules.find(({ ruleId }) => ruleId === "API-028")).toMatchObject({ status: "unknown" });
    expect(legacy.rules.find(({ ruleId }) => ruleId === "BOUNDARY-077")).toMatchObject({ status: "not-applicable" });

    const unrelated = evaluatePortRealization({ owner, graph: baseGraph({ status: "unknown",
      unknown: [{ file: "apps/shop/src/features/billing/application/use.ts", reason: "outside-owner" }] }) });
    expect(unrelated.unknown.filter(({ ruleId }) => ruleId === "API-028")).toEqual([]);
    expect(unrelated.findings.some(({ ruleId }) => ruleId === "API-028")).toBe(true);
  });

  it("keeps a legacy inbound binding unknown at its observed adapter point when binding facts are omitted", () => {
    const portId = "orders::apps/shop/src/features/orders/application/ports/in/order-port.ts#OrderPort";
    const adapterId = "orders::apps/shop/src/features/orders/infrastructure/adapters/in/order-handler.ts#handleOrder";
    const pointFile = "apps/shop/src/features/orders/infrastructure/adapters/in/order-handler.ts";
    const pointLocation = { file: pointFile, line: 7, column: 3 };
    const graph = baseGraph({
      portContracts: undefined,
      uses: [],
      bindings: undefined,
      symbols: [{ id: portId, owner: "orders", file: "apps/shop/src/features/orders/application/ports/in/order-port.ts",
        name: "OrderPort", responsibilities: ["inbound-port"], location: { file: "apps/shop/src/features/orders/application/ports/in/order-port.ts", line: 2, column: 1 } }],
      adapterPoints: [{ symbolId: adapterId, owner: "orders", file: pointFile, name: "handleOrder", direction: "in",
        location: pointLocation, status: "declared", ports: [portId], portBindings: [] }],
    });

    const result = evaluatePortRealization({ owner, graph });
    const bindingUnknown = result.unknown.find(({ ruleId }) => ruleId === "BOUNDARY-077");
    expect(bindingUnknown).toMatchObject({
      path: pointFile,
      evidence: [expect.objectContaining({ relation: "unresolved-inbound-port-adapter-binding", port: portId,
        source: adapterId, site: pointLocation })],
    });
    expect(result.rules.find(({ ruleId }) => ruleId === "BOUNDARY-077")).toMatchObject({ status: "unknown", paths: [pointFile] });
  });
});
