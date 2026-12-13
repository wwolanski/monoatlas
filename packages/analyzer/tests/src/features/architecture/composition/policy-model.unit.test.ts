import { describe, expect, it } from "vitest";

import { resolveArchitecturePolicyModel } from "#src/features/architecture/composition/policy-effects.js";
import { createReferenceArchitecture } from "@monoatlas/analyzer/architecture";

function references() {
  const architecture = { extensions: { "backend-integration": false }, features: {
    orders: { extensions: { "backend-integration": false } },
    billing: { extensions: { "backend-integration": true } },
  } };
  return ["orders", "billing"].map((featureName) => createReferenceArchitecture({ architecture, featureName }));
}

describe("shared repository policy boundaries", () => {
  it("keeps a repository boundary required when one feature requires it and another does not", () => {
    const inputs = references();
    const original = structuredClone(inputs);
    const model = resolveArchitecturePolicyModel({ references: inputs });
    const shared = model.boundaries.filter((node) => node.nodeId === "transport.shared-http");
    expect(shared).toHaveLength(1);
    expect(shared[0]).toMatchObject({ path: "src/shared/http", presence: "required", owner: "repository", role: "infrastructure", module: "transport" });
    expect(shared[0].provenance).toContainEqual(expect.objectContaining({
      id: "http-client", affectedModules: ["backend-integration", "transport"],
    }));
    expect(model.boundaries.some((node) => node.owner === "orders")).toBe(true);
    expect(model.boundaries.some((node) => node.owner === "billing")).toBe(true);
    expect(resolveArchitecturePolicyModel({ references: [...inputs].reverse() })).toEqual(model);
    expect(inputs).toEqual(original);
  });

  it.each(["role", "nodeId", "owner", "module", "kind"])("rejects conflicting %s on a shared path", (field) => {
    const inputs = references();
    const node = inputs[1].nodes.find((candidate) => candidate.nodeId === "transport.shared-http");
    Object.assign(node!, { [field]: `conflicting-${field}` });
    expect(() => resolveArchitecturePolicyModel({ references: inputs }))
      .toThrow(/Conflicting policy boundaries/);
  });

  it("does not merge incompatible presence contracts or feature-owned boundaries", () => {
    const inputs = references();
    Object.assign(inputs[1].nodes.find((node) => node.nodeId === "transport.shared-http")!, { presence: "illustrative" });
    expect(() => resolveArchitecturePolicyModel({ references: inputs })).toThrow(/Conflicting policy boundaries/);
    const [feature] = references();
    const changed = structuredClone(feature);
    const boundary = changed.nodes.find((node) => node.owner === "orders");
    Object.assign(boundary!, { presence: boundary!.presence === "required" ? "optional" : "required" });
    expect(() => resolveArchitecturePolicyModel({ references: [feature, changed] })).toThrow(/Conflicting policy boundaries/);
  });
});
