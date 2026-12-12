import { describe, expect, it } from "vitest";

import {
  evaluatePortAdapterEffect,
  getPortAdapterPolicyProjection,
  hasPortAdapterPolicyEvaluator,
} from "#src/features/architecture/domain/port-adapter-contract.js";

const reference = {
  profile: "feature-layered",
  version: 2,
  nodes: [
    { owner: "orders", nodeId: "feature.application", path: "src/features/orders/use-cases", role: "application" },
    { owner: "orders", nodeId: "feature.ports-dir", path: "src/features/orders/contracts/ports", role: "application", responsibility: "outbound-port" },
    { owner: "orders", nodeId: "feature.infrastructure", path: "src/features/orders/technical", role: "infrastructure" },
    { owner: "orders", nodeId: "feature.storage-dir", path: "src/features/orders/technical/storage", role: "infrastructure", responsibility: "technical-integration" },
    { owner: "orders", nodeId: "feature.adapters-dir", path: "src/features/orders/technical/adapters", role: "infrastructure", responsibility: "outbound-adapter" },
    { owner: "orders", nodeId: "feature.composition", path: "src/features/orders/wiring", role: "composition" },
    { owner: "orders", nodeId: "feature.cache", path: "src/features/orders/technical/cache", role: "infrastructure", module: "server-cache" },
    { owner: "cart", nodeId: "feature.application", path: "src/features/cart/use-cases", role: "application" },
  ],
};

const effect = (definitionId, owner = "orders", applicability = "applicable") => ({ definitionId, owner, applicability });
const node = (nodeId) => reference.nodes.find((entry) => entry.owner === "orders" && entry.nodeId === nodeId);

describe("ports-and-adapters policy evaluator", () => {
  it("blocks a port dependency on its own application implementation and follows renamed boundaries", () => {
    expect(evaluatePortAdapterEffect(effect("port-application-dependencies"), {
      reference, node: node("feature.ports-dir"), facts: { targetPath: "src/features/orders/use-cases/place-order.ts" },
    }).permission).toBe("forbidden");
    expect(evaluatePortAdapterEffect(effect("port-application-dependencies"), {
      reference, node: node("feature.ports-dir"), facts: { targetPath: "src/features/orders/contracts/ports/order-port.ts" },
    }).permission).toBe("allowed");
    expect(evaluatePortAdapterEffect(effect("port-application-dependencies"), {
      reference, node: node("feature.ports-dir"), facts: { targetPath: "src/features/cart/use-cases/place-order.ts" },
    }).permission).toBe("out-of-scope");
  });

  it("blocks technical storage dependencies while excluding separately classified cache", () => {
    expect(evaluatePortAdapterEffect(effect("technical-application-dependencies"), {
      reference, node: node("feature.storage-dir"), facts: { targetPath: "src/features/orders/use-cases/place-order.ts" },
    }).permission).toBe("forbidden");
    expect(evaluatePortAdapterEffect(effect("technical-application-dependencies"), {
      reference, node: node("feature.cache"), path: "src/features/orders/technical/cache/client.ts",
      facts: { targetPath: "src/features/orders/use-cases/place-order.ts" },
    }).permission).toBe("out-of-scope");
  });

  it("limits concrete adapter imports to adapters, composition and classified tests", () => {
    const facts = { targetPath: "src/features/orders/technical/adapters/http.ts" };
    expect(evaluatePortAdapterEffect(effect("adapter-privacy"), {
      reference, node: { owner: "orders", nodeId: "feature.ui", path: "src/features/orders/ui", role: "ui" }, facts,
    }).permission).toBe("forbidden");
    expect(evaluatePortAdapterEffect(effect("adapter-privacy"), {
      reference, node: node("feature.composition"), facts,
    }).permission).toBe("allowed");
    expect(evaluatePortAdapterEffect(effect("adapter-privacy"), {
      reference, node: { owner: "orders", nodeId: "repository.tests", path: "tests/orders", role: "test-only" },
      facts: { ...facts, sourceIsTest: true },
    }).permission).toBe("allowed");
  });

  it("requires a recognized exported adapter point to resolve at least one own port", () => {
    const input = { reference, node: node("feature.adapters-dir"), path: "src/features/orders/technical/adapters/http.ts" };
    expect(evaluatePortAdapterEffect(effect("adapter-port-declaration"), {
      ...input, facts: { adapterPoint: { name: "createHttpAdapter", status: "missing", ports: [] } },
    }).permission).toBe("forbidden");
    expect(evaluatePortAdapterEffect(effect("adapter-port-declaration"), {
      ...input, facts: { adapterPoint: { name: "createHttpAdapter", status: "invalid", ports: [], reason: "Only an auxiliary DTO type resolved." } },
    }).permission).toBe("forbidden");
    expect(evaluatePortAdapterEffect(effect("adapter-port-declaration"), {
      ...input, facts: { adapterPoint: { name: "createHttpAdapter", status: "declared", ports: ["orders::ports#OrderPort"] } },
    }).permission).toBe("allowed");
    expect(evaluatePortAdapterEffect(effect("adapter-port-declaration"), {
      ...input, facts: { adapterPoint: { name: "createHttpAdapter", status: "unknown", ports: [], reason: "The declaration uses an unsupported form." } },
    }).permission).toBe("unknown");
  });

  it("keeps activation, unrelated effects and projection support explicit", () => {
    expect(evaluatePortAdapterEffect(effect("port-application-dependencies", "orders", "out-of-scope"), {
      reference, node: node("feature.ports-dir"), facts: { targetPath: "src/features/orders/use-cases/place-order.ts" },
    }).permission).toBe("out-of-scope");
    expect(evaluatePortAdapterEffect(effect("port-application-dependencies", "cart"), {
      reference, node: node("feature.ports-dir"), facts: { targetPath: "src/features/orders/use-cases/place-order.ts" },
    }).permission).toBe("out-of-scope");
    expect(evaluatePortAdapterEffect(effect("unrelated"), { reference, node: node("feature.ports-dir") }).permission).toBe("unknown");
    expect(hasPortAdapterPolicyEvaluator("adapter-port-declaration")).toBe(true);
    expect(getPortAdapterPolicyProjection("port-application-dependencies").support).toBe("spatial");
    expect(getPortAdapterPolicyProjection("adapter-port-declaration").support).toBe("spatial");
  });
});
