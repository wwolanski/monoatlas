import { describe, expect, it } from "vitest";

import {
  evaluateExplicitPortDependencyEffect,
  getExplicitPortPolicyProjection,
} from "#src/features/architecture/domain/explicit-port-contract.js";

const effect = (applicability: "applicable" | "unknown" | "out-of-scope" = "applicable") => ({
  definitionId: "explicit-port-dependencies",
  owner: "orders",
  applicability,
});
const reference = ({ ports = true } = {}) => ({
  profile: "feature-layered",
  version: 2,
  nodes: [
    { owner: "orders", nodeId: "feature.application", path: "src/features/orders/application", role: "application" },
    ...(ports ? [{ owner: "orders", nodeId: "feature.ports-dir", path: "src/features/orders/application/ports", role: "application" }] : []),
    { owner: "orders", nodeId: "feature.infrastructure", path: "src/features/orders/infrastructure", role: "infrastructure" },
    { owner: "billing", nodeId: "feature.application", path: "src/features/billing/application", role: "application" },
  ],
});
const adapter = { owner: "orders", role: "infrastructure", path: "src/features/orders/infrastructure/api/client.ts" };

describe("explicit port dependency contract", () => {
  it("projects active infrastructure dependencies as conditional until a target is observed", () => {
    expect(evaluateExplicitPortDependencyEffect(effect(), { reference: reference(), node: adapter }).permission).toBe("conditional");
    expect(getExplicitPortPolicyProjection("explicit-port-dependencies").support).toBe("spatial");
  });

  it("allows dependencies into the owning feature's declared ports boundary", () => {
    expect(evaluateExplicitPortDependencyEffect(effect(), {
      reference: reference(), node: adapter,
      facts: { targetPath: "src/features/orders/application/ports/order-reader.ts" },
    })).toMatchObject({ permission: "allowed", presence: "out-of-scope" });
  });

  it("rejects dependencies into other application locations without requiring an adapter or port file", () => {
    expect(evaluateExplicitPortDependencyEffect(effect(), {
      reference: reference(), node: adapter,
      facts: { targetPath: "src/features/orders/application/use-cases/order.ts" },
    }).permission).toBe("forbidden");
  });

  it("rejects application dependencies when the optional ports boundary is absent", () => {
    expect(evaluateExplicitPortDependencyEffect(effect(), {
      reference: reference({ ports: false }), node: adapter,
      facts: { targetPath: "src/features/orders/application/use-cases/order.ts" },
    }).permission).toBe("forbidden");
  });

  it("leaves inactive features and dependencies outside the owning infrastructure out of scope", () => {
    expect(evaluateExplicitPortDependencyEffect(effect("out-of-scope"), { reference: reference(), node: adapter }).permission).toBe("out-of-scope");
    expect(evaluateExplicitPortDependencyEffect(effect(), {
      reference: reference(), node: adapter,
      facts: { targetPath: "src/features/billing/application/query.ts" },
    }).permission).toBe("out-of-scope");
    expect(evaluateExplicitPortDependencyEffect(effect(), {
      reference: reference(), node: { ...adapter, owner: "billing" },
    }).permission).toBe("out-of-scope");
  });
});
